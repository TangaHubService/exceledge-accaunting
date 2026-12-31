import { locationOf } from "../../lib/dimensions";
import {
  assertFundsAvailable,
  buildCashCountLines,
  buildMoneyPaidLines,
  buildMoneyReceivedLines,
  buildTransferLines,
  reverseJournalLines,
  roundMoney,
  transferTypeFor,
  type AllocationLine,
  type BankTransactionKind,
  type FinancialAccountKind,
  type JournalLineDraft,
} from "@exceledge/accounting-domain";
import type { FinancialAccount, Prisma } from "@prisma/client";
import { reverseRefund } from "../ar/ar.service";
import { advancedPrefs } from "../../lib/company-settings";
import { assertFunctionalDocument, controlAccounts, defaultsFor, explicitCurrency, money, nextNumber, undepositedFundsAccount } from "../../lib/documents";
import { inTransaction, prisma } from "../../lib/prisma";
import { createPayment, reversePayment } from "../ap/ap.service";
import { createReceipt, reverseReceipt } from "../ar/ar.service";
import { writeAudit } from "../audit/audit.service";
import { createAccount } from "../coa/coa.service";
import { createAndPostJournal, linesInJournalCurrency } from "../journals/journal.service";
import { normalizePage, pageArgs } from "../../lib/pagination";

export type Actor = {
  erpUserId?: number;
  erpRole?: string;
  meta?: { ipAddress?: string; userAgent?: string };
};

const DAY = 86_400_000;

export const KIND_LABELS: Record<FinancialAccountKind, string> = {
  BANK: "Bank",
  CASH: "Cash",
  PETTY_CASH: "Petty cash",
  MOBILE_MONEY: "Mobile money",
};

const GL_CODE_BASE: Record<FinancialAccountKind, number> = { CASH: 1100, BANK: 1110, PETTY_CASH: 1120, MOBILE_MONEY: 1130 };
const GL_DETAIL_TYPE: Record<FinancialAccountKind, string> = {
  CASH: "Cash on hand",
  BANK: "Bank",
  PETTY_CASH: "Cash on hand",
  MOBILE_MONEY: "Cash and cash equivalents",
};

const NUMBERING: Record<BankTransactionKind, [string, string]> = {
  RECEIPT: ["BANK_RECEIPT", "RCV"],
  PAYMENT: ["BANK_PAYMENT", "PMT"],
  TRANSFER: ["BANK_TRANSFER", "TRF"],
  BANK_CHARGE: ["BANK_CHARGE", "CHG"],
  INTEREST: ["BANK_INTEREST", "INT"],
  CASH_COUNT: ["CASH_COUNT", "CNT"],
};

export async function audit(companyId: string, actor: Actor, action: string, entityType: string, entityId: string, afterJson: unknown, beforeJson?: unknown) {
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action, entityType, entityId, beforeJson, afterJson, ...actor.meta });
}

export function startOfDay(value: Date | string) {
  const d = new Date(value);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function endOfDay(value: Date | string) {
  return new Date(startOfDay(value).getTime() + DAY - 1);
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** GL balance (debit − credit) of an account up to the end of `asOf`, or all postings when omitted. */
export async function glBalance(companyId: string, accountId: string, asOf?: Date | string) {
  const sum = await prisma.glEntry.aggregate({
    where: { companyId, accountId, ...(asOf ? { transactionDate: { lte: endOfDay(asOf) } } : {}) },
    _sum: { debit: true, credit: true },
  });
  return roundMoney(money(sum._sum.debit) - money(sum._sum.credit));
}

export async function loadFinancialAccount(companyId: string, id: string, options: { active?: boolean } = {}) {
  const account = await prisma.financialAccount.findFirst({ where: { id, companyId } });
  if (!account) throw new Error("Bank or cash account does not exist");
  if (options.active && !account.isActive) throw new Error(`${account.name} is inactive`);
  return account;
}

async function postBanking(
  companyId: string,
  input: {
    journalDate: Date;
    description: string;
    referenceNumber?: string;
    currencyCode?: string;
    exchangeRate?: number;
    sourceDocumentType: string;
    sourceDocumentId: string;
    sourceDocumentNumber?: string;
    lines: JournalLineDraft[];
    branchId?: string | null;
  },
  actor: Actor,
) {
  return createAndPostJournal(
    companyId,
    {
      journalDate: input.journalDate,
      journalType: "AUTOMATIC",
      description: input.description,
      referenceNumber: input.referenceNumber,
      currencyCode: input.currencyCode,
      exchangeRate: input.exchangeRate,
      branchId: input.branchId ?? undefined,
      sourceModule: "BANKING",
      sourceDocumentType: input.sourceDocumentType,
      sourceDocumentId: input.sourceDocumentId,
      sourceDocumentNumber: input.sourceDocumentNumber,
      status: "APPROVED",
      lines: input.lines,
    },
    actor,
  );
}

async function assertReferenceFree(companyId: string, financialAccountId: string, input: { reference?: string | null; chequeNumber?: string | null }) {
  const checks: Prisma.BankTransactionWhereInput[] = [];
  // Advanced settings can let a cheque number be used again, for example after a cheque book is replaced.
  const chequeNumber = input.chequeNumber && (await advancedPrefs(companyId)).uniqueCheques ? input.chequeNumber : null;
  if (input.reference) checks.push({ reference: { equals: input.reference, mode: "insensitive" } });
  if (chequeNumber) checks.push({ chequeNumber: { equals: chequeNumber, mode: "insensitive" } });
  if (!checks.length) return;
  const clash = await prisma.bankTransaction.findFirst({ where: { companyId, financialAccountId, status: "POSTED", OR: checks } });
  if (clash) {
    const what = input.chequeNumber && clash.chequeNumber?.toLowerCase() === input.chequeNumber.toLowerCase() ? `Cheque ${input.chequeNumber}` : `Reference ${input.reference}`;
    throw new Error(`${what} is already used on this account (${clash.number})`);
  }
}

async function nextFreeGlCode(companyId: string, kind: FinancialAccountKind) {
  const used = new Set((await prisma.account.findMany({ where: { companyId }, select: { code: true } })).map((a) => a.code));
  const base = GL_CODE_BASE[kind];
  const candidates = [...Array.from({ length: 9 }, (_, i) => base + 1 + i), ...Array.from({ length: 50 }, (_, i) => 1150 + i)];
  const code = candidates.find((c) => !used.has(String(c)));
  if (!code) throw new Error("No free account code is left between 1100 and 1199; choose an existing GL account instead");
  return String(code);
}

/* ── Financial accounts ─────────────────────────────────────────────── */

type AccountInput = {
  kind: FinancialAccountKind;
  name: string;
  accountNumber?: string;
  bankName?: string;
  branchName?: string;
  swiftCode?: string;
  provider?: string;
  currency?: string;
  glAccountId?: string;
  openingBalance?: number;
  dateOpened: string | Date;
  reconcileFrom?: string | Date;
  allowOverdraft?: boolean;
  custodian?: string;
  notes?: string;
};

export async function createFinancialAccount(companyId: string, input: AccountInput, actor: Actor = {}) {
  const name = input.name.trim();
  if (await prisma.financialAccount.findFirst({ where: { companyId, name: { equals: name, mode: "insensitive" } } })) {
    throw new Error(`An account named ${name} already exists`);
  }
  const opening = roundMoney(input.openingBalance ?? 0);
  const dateOpened = startOfDay(input.dateOpened);
  let glAccountId = input.glAccountId;
  if (glAccountId) {
    const gl = await prisma.account.findFirst({ where: { id: glAccountId, companyId } });
    if (!gl) throw new Error("GL account does not exist");
    if (gl.type !== "ASSET") throw new Error(`${gl.code} ${gl.name} is not an asset account`);
    if (!gl.isActive) throw new Error(`${gl.code} ${gl.name} is inactive`);
    const linked = await prisma.financialAccount.findFirst({ where: { companyId, glAccountId } });
    if (linked) throw new Error(`${gl.code} ${gl.name} is already used by ${linked.name}`);
    if (opening !== 0 && (await prisma.glEntry.count({ where: { companyId, accountId: gl.id } }))) {
      throw new Error(`${gl.code} ${gl.name} already carries postings; leave the opening balance at zero`);
    }
  } else {
    const code = await nextFreeGlCode(companyId, input.kind);
    const clash = await prisma.account.findFirst({ where: { companyId, type: "ASSET", name: { equals: name, mode: "insensitive" } } });
    const gl = await createAccount(
      companyId,
      {
        code,
        name: clash ? `${name} (${code})` : name,
        type: "ASSET",
        currency: input.currency,
        isCashAccount: true,
        bankReconciliationRequired: input.kind === "BANK" || input.kind === "MOBILE_MONEY",
        // QuickBooks account type ||| detail type, as the chart of accounts screen stores it.
        reportingGroup: `Cash and cash equivalents|||${GL_DETAIL_TYPE[input.kind]}`,
        description: `${KIND_LABELS[input.kind]} account ${name}`,
      },
      { ...actor, erpUserId: actor.erpUserId ?? 0 },
    );
    glAccountId = gl.id;
  }
  const account = await prisma.financialAccount.create({
    data: {
      companyId,
      kind: input.kind,
      name,
      accountNumber: input.accountNumber,
      bankName: input.bankName,
      branchName: input.branchName,
      swiftCode: input.swiftCode,
      provider: input.provider,
      currency: input.currency ?? "RWF",
      glAccountId,
      openingBalance: opening,
      dateOpened,
      reconcileFrom: input.reconcileFrom ? startOfDay(input.reconcileFrom) : dateOpened,
      allowOverdraft: input.allowOverdraft ?? input.kind === "BANK",
      custodian: input.custodian,
      notes: input.notes,
      createdByErpUserId: actor.erpUserId,
    },
  });
  if (opening !== 0) {
    const defaults = await defaultsFor(companyId);
    const contra = defaults.suspenseAccountId ?? defaults.retainedEarningsId;
    if (!contra) throw new Error("Map the suspense or retained earnings account before entering an opening balance");
    const amount = Math.abs(opening);
    const lines: JournalLineDraft[] =
      opening > 0
        ? [
            { accountId: glAccountId, description: `Opening balance ${name}`, debit: amount, credit: 0 },
            { accountId: contra, description: `Opening balance ${name}`, debit: 0, credit: amount },
          ]
        : [
            { accountId: contra, description: `Opening balance ${name}`, debit: amount, credit: 0 },
            { accountId: glAccountId, description: `Opening balance ${name}`, debit: 0, credit: amount },
          ];
    const journal = await postBanking(
      companyId,
      { journalDate: dateOpened, description: `Opening balance ${name}`, sourceDocumentType: "FinancialAccountOpening", sourceDocumentId: account.id, sourceDocumentNumber: name, lines },
      actor,
    );
    const entry = await prisma.glEntry.findFirst({ where: { companyId, journalId: journal.id, accountId: glAccountId } });
    if (entry) {
      await prisma.bankMatch.create({
        data: {
          companyId,
          financialAccountId: account.id,
          method: "OPENING",
          clearedDate: dateOpened,
          createdByErpUserId: actor.erpUserId,
          entries: { create: { glEntryId: entry.id, amount: opening, entryDate: entry.transactionDate } },
        },
      });
    }
  }
  await audit(companyId, actor, "CREATE", "FinancialAccount", account.id, { ...account, openingBalance: opening });
  return getFinancialAccount(companyId, account.id);
}

export async function updateFinancialAccount(
  companyId: string,
  id: string,
  input: Partial<Pick<AccountInput, "name" | "accountNumber" | "bankName" | "branchName" | "swiftCode" | "provider" | "allowOverdraft" | "custodian" | "notes" | "reconcileFrom">> & { isActive?: boolean },
  actor: Actor = {},
) {
  const before = await loadFinancialAccount(companyId, id);
  if (input.name && input.name.trim().toLowerCase() !== before.name.toLowerCase()) {
    if (await prisma.financialAccount.findFirst({ where: { companyId, name: { equals: input.name.trim(), mode: "insensitive" }, NOT: { id } } })) {
      throw new Error(`An account named ${input.name.trim()} already exists`);
    }
  }
  if (input.reconcileFrom && (await prisma.bankReconciliation.count({ where: { companyId, financialAccountId: id, status: "COMPLETED" } }))) {
    throw new Error("The reconcile-from date can't change after a reconciliation has been completed");
  }
  if (input.isActive === false && (await prisma.bankReconciliation.count({ where: { companyId, financialAccountId: id, status: { not: "COMPLETED" } } }))) {
    throw new Error("Finish or discard the open reconciliation before deactivating this account");
  }
  const updated = await prisma.financialAccount.update({
    where: { id },
    data: {
      name: input.name?.trim(),
      accountNumber: input.accountNumber,
      bankName: input.bankName,
      branchName: input.branchName,
      swiftCode: input.swiftCode,
      provider: input.provider,
      allowOverdraft: input.allowOverdraft,
      custodian: input.custodian,
      notes: input.notes,
      isActive: input.isActive,
      reconcileFrom: input.reconcileFrom ? startOfDay(input.reconcileFrom) : undefined,
    },
  });
  await audit(companyId, actor, "UPDATE", "FinancialAccount", id, updated, before);
  return getFinancialAccount(companyId, id);
}

async function describeAccounts(companyId: string, accounts: FinancialAccount[]) {
  const glAccounts = await prisma.account.findMany({ where: { companyId, id: { in: accounts.map((a) => a.glAccountId) } }, select: { id: true, code: true, name: true } });
  const sums = await prisma.glEntry.groupBy({
    by: ["accountId"],
    where: { companyId, accountId: { in: accounts.map((a) => a.glAccountId) } },
    _sum: { debit: true, credit: true },
  });
  const completed = await prisma.bankReconciliation.findMany({
    where: { companyId, financialAccountId: { in: accounts.map((a) => a.id) }, status: "COMPLETED" },
    orderBy: { statementDate: "desc" },
    distinct: ["financialAccountId"],
  });
  const open = await prisma.bankReconciliation.findMany({ where: { companyId, financialAccountId: { in: accounts.map((a) => a.id) }, status: { not: "COMPLETED" } } });
  const unmatched = await prisma.bankStatementLine.groupBy({
    by: ["financialAccountId"],
    where: { companyId, financialAccountId: { in: accounts.map((a) => a.id) }, matchId: null },
    _count: { _all: true },
  });
  return accounts.map((a) => {
    const gl = glAccounts.find((g) => g.id === a.glAccountId);
    const s = sums.find((x) => x.accountId === a.glAccountId);
    const last = completed.find((r) => r.financialAccountId === a.id);
    const current = open.find((r) => r.financialAccountId === a.id);
    return {
      id: a.id,
      kind: a.kind,
      name: a.name,
      accountNumber: a.accountNumber,
      bankName: a.bankName,
      branchName: a.branchName,
      swiftCode: a.swiftCode,
      provider: a.provider,
      currency: a.currency,
      glAccountId: a.glAccountId,
      glAccountCode: gl?.code ?? null,
      glAccountName: gl?.name ?? null,
      openingBalance: money(a.openingBalance),
      balance: roundMoney(money(s?._sum.debit) - money(s?._sum.credit)),
      dateOpened: a.dateOpened,
      reconcileFrom: a.reconcileFrom,
      isActive: a.isActive,
      allowOverdraft: a.allowOverdraft,
      custodian: a.custodian,
      notes: a.notes,
      lastReconciledTo: last?.statementDate ?? null,
      lastReconciledBalance: last ? money(last.statementBalance) : null,
      openReconciliation: current ? { id: current.id, number: current.number, status: current.status, statementDate: current.statementDate } : null,
      unmatchedStatementLines: unmatched.find((u) => u.financialAccountId === a.id)?._count._all ?? 0,
    };
  });
}

export async function listFinancialAccounts(companyId: string, filter: { includeInactive?: boolean } = {}) {
  const accounts = await prisma.financialAccount.findMany({
    where: { companyId, ...(filter.includeInactive ? {} : { isActive: true }) },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  return describeAccounts(companyId, accounts);
}

export async function getFinancialAccount(companyId: string, id: string) {
  const account = await loadFinancialAccount(companyId, id);
  const [described] = await describeAccounts(companyId, [account]);
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const month = await prisma.glEntry.aggregate({
    where: { companyId, accountId: account.glAccountId, transactionDate: { gte: monthStart } },
    _sum: { debit: true, credit: true },
  });
  const statements = await prisma.bankStatement.count({ where: { companyId, financialAccountId: id } });
  return { ...described, monthIn: money(month._sum.debit), monthOut: money(month._sum.credit), statementCount: statements };
}

/* ── Transactions ───────────────────────────────────────────────────── */

type MoneyInput = {
  financialAccountId: string;
  transactionDate: string | Date;
  /** Account lines; not used with a customer or supplier, whose money posts to their control account. */
  lines?: AllocationLine[];
  /** Amount received from a customer or paid to a supplier. */
  amount?: number;
  customerId?: string;
  supplierId?: string;
  /** Invoices (customer) or bills (supplier) settled by the amount; the rest stays on account. */
  allocations?: Array<{ documentId: string; amount: number }>;
  kind?: BankTransactionKind;
  method?: string;
  reference?: string;
  chequeNumber?: string;
  partyType?: string;
  partyName?: string;
  relatedCustomerId?: string;
  description?: string;
  statementLineId?: string;
  skipFundsCheck?: boolean;
  /** Location (branch) of the whole transaction */
  branchId?: string | null;
};

const AR_METHODS: Record<string, "CASH" | "BANK" | "MOBILE_MONEY" | "CARD" | "CHEQUE"> = { CASH: "CASH", BANK_TRANSFER: "BANK", EFT: "BANK", MOBILE_MONEY: "MOBILE_MONEY", CARD: "CARD", CHEQUE: "CHEQUE" };
const AP_METHODS: Record<string, "CASH" | "BANK" | "MOBILE_MONEY" | "CHEQUE" | "EFT"> = { CASH: "CASH", BANK_TRANSFER: "BANK", CARD: "BANK", EFT: "EFT", MOBILE_MONEY: "MOBILE_MONEY", CHEQUE: "CHEQUE" };
const KIND_METHOD: Record<FinancialAccountKind, "CASH" | "BANK" | "MOBILE_MONEY"> = { CASH: "CASH", PETTY_CASH: "CASH", BANK: "BANK", MOBILE_MONEY: "MOBILE_MONEY" };

/** Control accounts carry a subledger, so money reaches them only through a customer, a supplier or Inventory. */
async function assertNoControlAccounts(companyId: string, lines: AllocationLine[]) {
  const controls = await controlAccounts(companyId);
  const hit = lines.find((l) => controls.has(l.accountId));
  if (!hit) return;
  const receivables = controls.get(hit.accountId) === "receivables";
  const gl = await prisma.account.findFirst({ where: { id: hit.accountId, companyId }, select: { code: true, name: true } });
  if (controls.get(hit.accountId) === "inventory") {
    throw new Error(`${gl ? `${gl.code} ${gl.name}` : "This account"} is an inventory control account; record the stock in Inventory so quantities and value stay in step`);
  }
  throw new Error(
    `${gl ? `${gl.code} ${gl.name}` : "This account"} is a ${receivables ? "receivables" : "payables"} control account; choose the ${receivables ? "customer" : "supplier"} so their ledger is updated, or record it in ${receivables ? "Receivables" : "Payables"}`,
  );
}

/**
 * Money from a customer or to a supplier is recorded as an AR receipt or AP payment, which posts the one journal
 * (to the party's control account and their subledger); the bank transaction points at that journal and document.
 */
async function recordPartyMoney(companyId: string, direction: "IN" | "OUT", input: MoneyInput, actor: Actor) {
  const kind: BankTransactionKind = input.kind ?? (direction === "IN" ? "RECEIPT" : "PAYMENT");
  if (input.customerId && input.supplierId) throw new Error("Choose either a customer or a supplier, not both");
  if (input.customerId && (direction !== "IN" || kind !== "RECEIPT")) throw new Error("A customer can only be chosen on money received");
  if (input.supplierId && (direction !== "OUT" || kind !== "PAYMENT")) throw new Error("A supplier can only be chosen on a payment");
  if (input.lines?.length) throw new Error(`Money ${input.customerId ? "from a customer" : "to a supplier"} posts to their account; give the amount instead of account lines`);
  if (!(Number(input.amount) > 0)) throw new Error("Amount must be positive");
  const account = await loadFinancialAccount(companyId, input.financialAccountId, { active: true });
  await assertFunctionalDocument(companyId, account.currency);
  const amount = roundMoney(input.amount!);
  const date = startOfDay(input.transactionDate);
  if (direction === "OUT" && !input.skipFundsCheck) {
    assertFundsAvailable({ balance: await glBalance(companyId, account.glAccountId), amount, allowOverdraft: account.allowOverdraft, accountName: account.name });
  }
  await assertReferenceFree(companyId, account.id, { reference: input.reference, chequeNumber: input.chequeNumber });
  const defaults = await defaultsFor(companyId);
  const allocations = input.allocations ?? [];
  const description = input.description?.trim() || undefined;
  let party: { name: string; controlAccountId?: string | null };
  let link: { customerId?: string; supplierId?: string; arReceiptId?: string; apPaymentId?: string; journalId: string | null; partyType: string };
  if (input.customerId) {
    const receipt = await createReceipt(
      companyId,
      {
        customerId: input.customerId,
        receiptDate: date,
        method: AR_METHODS[input.method ?? ""] ?? KIND_METHOD[account.kind],
        amount,
        reference: input.reference || input.chequeNumber || undefined,
        description,
        allocations: allocations.map((a) => ({ invoiceId: a.documentId, amount: a.amount })),
        financialAccountId: account.id,
      },
      actor,
    );
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: receipt.customerId } });
    party = { name: customer.name, controlAccountId: customer.arAccountId ?? defaults.accountsReceivableId };
    link = { customerId: customer.id, arReceiptId: receipt.id, journalId: receipt.journalId, partyType: "CUSTOMER" };
  } else {
    const payment = await createPayment(
      companyId,
      {
        supplierId: input.supplierId!,
        paymentDate: date,
        method: AP_METHODS[input.method ?? ""] ?? KIND_METHOD[account.kind],
        amount,
        reference: input.reference || input.chequeNumber || undefined,
        description,
        allocations: allocations.map((a) => ({ billId: a.documentId, amount: a.amount })),
        financialAccountId: account.id,
      },
      actor,
    );
    const supplier = await prisma.supplier.findUniqueOrThrow({ where: { id: payment.supplierId } });
    party = { name: supplier.name, controlAccountId: supplier.apAccountId ?? defaults.accountsPayableId };
    link = { supplierId: supplier.id, apPaymentId: payment.id, journalId: payment.journalId, partyType: "SUPPLIER" };
  }
  const [sequence, prefix] = NUMBERING[kind];
  const number = await nextNumber(companyId, sequence, prefix, { date: date });
  const txn = await prisma.bankTransaction.create({
    data: {
      ...link,
      companyId,
      number,
      kind,
      financialAccountId: account.id,
      transactionDate: date,
      amount,
      method: input.method,
      reference: input.reference || undefined,
      chequeNumber: input.chequeNumber || undefined,
      partyName: party.name,
      description: description ?? (direction === "IN" ? `Received from ${party.name}` : `Paid to ${party.name}`),
      lines: [{ accountId: party.controlAccountId, amount, description: allocations.length ? `${allocations.length} document(s) settled` : "On account" }],
      statementLineId: input.statementLineId,
      createdByErpUserId: actor.erpUserId,
    },
  });
  await audit(companyId, actor, "POST", "BankTransaction", txn.id, { number, kind, amount, account: account.name, party: party.name, arReceiptId: txn.arReceiptId, apPaymentId: txn.apPaymentId, allocations });
  return getTransaction(companyId, txn.id);
}

async function recordMoney(companyId: string, direction: "IN" | "OUT", input: MoneyInput, actor: Actor) {
  if (input.customerId || input.supplierId) return recordPartyMoney(companyId, direction, input, actor);
  if (!input.lines?.length) throw new Error("Add at least one account line, or choose a customer or supplier");
  if (input.allocations?.length) throw new Error("Invoices and bills can only be settled when a customer or supplier is chosen");
  await assertNoControlAccounts(companyId, input.lines);
  const branchId = await locationOf(companyId, input.branchId);
  const account = await loadFinancialAccount(companyId, input.financialAccountId, { active: true });
  const kind: BankTransactionKind = input.kind ?? (direction === "IN" ? "RECEIPT" : "PAYMENT");
  const date = startOfDay(input.transactionDate);
  const label = kind === "BANK_CHARGE" ? "Bank charges" : kind === "INTEREST" ? "Interest" : direction === "IN" ? `Received${input.partyName ? ` from ${input.partyName}` : ""}` : `Paid${input.partyName ? ` to ${input.partyName}` : ""}`;
  const description = input.description?.trim() || label;
  const lines = direction === "IN" ? buildMoneyReceivedLines(account.glAccountId, input.lines, description) : buildMoneyPaidLines(account.glAccountId, input.lines, description);
  const amount = roundMoney(input.lines.reduce((s, l) => s + l.amount, 0));
  if (direction === "OUT" && !input.skipFundsCheck) {
    assertFundsAvailable({ balance: await glBalance(companyId, account.glAccountId), amount, allowOverdraft: account.allowOverdraft, accountName: account.name });
  }
  await assertReferenceFree(companyId, account.id, { reference: input.reference, chequeNumber: input.chequeNumber });
  const [sequence, prefix] = NUMBERING[kind];
  let relatedCustomerId: string | undefined;
  if (input.relatedCustomerId) {
    if (direction !== "OUT") throw new Error("Only money paid out can be linked to a customer as a refund");
    const customer = await prisma.customer.findFirst({ where: { id: input.relatedCustomerId, companyId }, select: { id: true } });
    if (!customer) throw new Error("Customer does not exist");
    relatedCustomerId = customer.id;
  }
  const number = await nextNumber(companyId, sequence, prefix, { date: date });
  const txn = await prisma.bankTransaction.create({
    data: {
      companyId,
      number,
      kind,
      financialAccountId: account.id,
      transactionDate: date,
      amount,
      method: input.method,
      reference: input.reference || undefined,
      chequeNumber: input.chequeNumber || undefined,
      partyType: input.partyType,
      partyName: input.partyName,
      relatedCustomerId,
      description,
      branchId,
      lines: input.lines.map((l) => ({ accountId: l.accountId, amount: roundMoney(l.amount), description: l.description ?? null, ...(l.costCentre ? { costCentre: l.costCentre } : {}), ...(l.project ? { project: l.project } : {}) })),
      statementLineId: input.statementLineId,
      createdByErpUserId: actor.erpUserId,
    },
  });
  const journal = await postBanking(
    companyId,
    { journalDate: date, description, referenceNumber: input.reference || number, currencyCode: explicitCurrency(account.currency), sourceDocumentType: "BankTransaction", sourceDocumentId: txn.id, sourceDocumentNumber: number, branchId, lines },
    actor,
  );
  await prisma.bankTransaction.update({ where: { id: txn.id }, data: { journalId: journal.id } });
  await audit(companyId, actor, "POST", "BankTransaction", txn.id, { number, kind, amount, account: account.name, lines: input.lines });
  return getTransaction(companyId, txn.id);
}

// A transaction row and its journal commit together; a failed posting rolls the row back and its error surfaces as is.
export function receiveMoney(companyId: string, input: MoneyInput, actor: Actor = {}) {
  return inTransaction(() => recordMoney(companyId, "IN", { ...input, kind: input.kind ?? "RECEIPT" }, actor));
}

export function makePayment(companyId: string, input: MoneyInput, actor: Actor = {}) {
  return inTransaction(() => recordMoney(companyId, "OUT", { ...input, kind: input.kind ?? "PAYMENT" }, actor));
}

/* ── Banking received payments ──────────────────────────────────────── */

/** Customer payments kept in undeposited funds that no deposit has taken in yet, oldest first. */
export async function undepositedReceipts(companyId: string) {
  const rows = await prisma.arReceipt.findMany({
    where: { companyId, status: "POSTED", heldForDeposit: true, depositTransactionId: null },
    include: { customer: { select: { name: true } } },
    orderBy: [{ receiptDate: "asc" }, { receiptNumber: "asc" }],
    take: 1000,
  });
  return rows.map((r) => ({ id: r.id, number: r.receiptNumber, date: r.receiptDate, customerName: r.customer.name, method: r.method, reference: r.reference, amount: money(r.amount) }));
}

/**
 * A bank deposit made of received payments, other money, or both. The payments leave undeposited funds for the bank
 * account as one amount, the way the bank shows it, and each can be in one deposit only.
 */
export function depositMoney(companyId: string, input: MoneyInput & { receiptIds?: string[] }, actor: Actor = {}) {
  return inTransaction(async () => {
    const { receiptIds, ...rest } = input;
    if (!receiptIds?.length) return receiveMoney(companyId, rest, actor);
    if (rest.customerId || rest.supplierId) throw new Error("Choose received payments or one customer, not both");
    if (new Set(receiptIds).size !== receiptIds.length) throw new Error("The same payment is in this deposit twice");
    const receipts = await prisma.arReceipt.findMany({ where: { id: { in: receiptIds }, companyId }, include: { customer: { select: { name: true } } }, orderBy: [{ receiptDate: "asc" }, { receiptNumber: "asc" }] });
    if (receipts.length !== receiptIds.length) throw new Error("A payment on this deposit does not exist");
    const date = startOfDay(rest.transactionDate);
    const late = receipts.find((r) => startOfDay(r.receiptDate) > date);
    if (late) throw new Error(`Payment ${late.receiptNumber} was received after the deposit date`);
    const account = await loadFinancialAccount(companyId, rest.financialAccountId, { active: true });
    const held = await undepositedFundsAccount(companyId);
    if (account.glAccountId === held) throw new Error("Choose the bank account the money went into, not Undeposited funds");
    await assertFunctionalDocument(companyId, account.currency);
    const lines = [...receipts.map((r) => ({ accountId: held, amount: money(r.amount), description: `${r.receiptNumber} ${r.customer.name}`.slice(0, 300) })), ...(rest.lines ?? [])];
    const saved = await receiveMoney(companyId, { ...rest, amount: undefined, lines, partyName: rest.partyName ?? (receipts.every((r) => r.customerId === receipts[0].customerId) ? receipts[0].customer.name : undefined) }, actor);
    const claimed = await prisma.arReceipt.updateMany({ where: { id: { in: receiptIds }, companyId, status: "POSTED", heldForDeposit: true, depositTransactionId: null }, data: { depositTransactionId: saved.id } });
    if (claimed.count !== receiptIds.length) throw new Error("A payment on this deposit was already banked or reversed; refresh the list");
    return saved;
  });
}

type TransferInput = { fromAccountId: string; toAccountId: string; transactionDate: string | Date; amount: number; fee?: number; reference?: string; chequeNumber?: string; description?: string };

export function transferFunds(companyId: string, input: TransferInput, actor: Actor = {}) {
  return inTransaction(() => transfer(companyId, input, actor));
}

async function transfer(companyId: string, input: TransferInput, actor: Actor) {
  const from = await loadFinancialAccount(companyId, input.fromAccountId, { active: true });
  const to = await loadFinancialAccount(companyId, input.toAccountId, { active: true });
  if (from.currency !== to.currency) throw new Error(`${from.name} is in ${from.currency} and ${to.name} is in ${to.currency}; transfers between currencies aren't supported yet`);
  const defaults = await defaultsFor(companyId);
  const lines = buildTransferLines({ fromAccountId: from.glAccountId, toAccountId: to.glAccountId, amount: input.amount, fee: input.fee, feeAccountId: defaults.bankChargesId });
  const amount = roundMoney(input.amount);
  const fee = roundMoney(input.fee ?? 0);
  assertFundsAvailable({ balance: await glBalance(companyId, from.glAccountId), amount: amount + fee, allowOverdraft: from.allowOverdraft, accountName: from.name });
  await assertReferenceFree(companyId, from.id, { reference: input.reference, chequeNumber: input.chequeNumber });
  const transferType = transferTypeFor(from.kind, to.kind);
  const label = { DEPOSIT: "Deposit", WITHDRAWAL: "Withdrawal", REPLENISHMENT: "Petty cash replenishment", TRANSFER: "Transfer" }[transferType];
  const description = input.description?.trim() || `${label}: ${from.name} to ${to.name}`;
  const date = startOfDay(input.transactionDate);
  const number = await nextNumber(companyId, ...NUMBERING.TRANSFER, { date: date });
  const txn = await prisma.bankTransaction.create({
    data: {
      companyId,
      number,
      kind: "TRANSFER",
      transferType,
      financialAccountId: from.id,
      counterFinancialAccountId: to.id,
      transactionDate: date,
      amount,
      fee,
      reference: input.reference || undefined,
      chequeNumber: input.chequeNumber || undefined,
      description,
      createdByErpUserId: actor.erpUserId,
    },
  });
  const journal = await postBanking(
    companyId,
    { journalDate: date, description, referenceNumber: input.reference || number, currencyCode: explicitCurrency(from.currency), sourceDocumentType: "BankTransaction", sourceDocumentId: txn.id, sourceDocumentNumber: number, lines },
    actor,
  );
  await prisma.bankTransaction.update({ where: { id: txn.id }, data: { journalId: journal.id } });
  await audit(companyId, actor, "POST", "BankTransaction", txn.id, { number, kind: "TRANSFER", transferType, amount, fee, from: from.name, to: to.name });
  return getTransaction(companyId, txn.id);
}

type CashCountInput = { financialAccountId: string; countDate: string | Date; counted: number; overShortAccountId?: string; description?: string };

export function recordCashCount(companyId: string, input: CashCountInput, actor: Actor = {}) {
  return inTransaction(() => cashCount(companyId, input, actor));
}

async function cashCount(companyId: string, input: CashCountInput, actor: Actor) {
  const account = await loadFinancialAccount(companyId, input.financialAccountId, { active: true });
  if (account.kind !== "CASH" && account.kind !== "PETTY_CASH") throw new Error("Cash counts are for cash and petty cash accounts");
  const date = startOfDay(input.countDate);
  const bookBalance = await glBalance(companyId, account.glAccountId, date);
  const { difference, lines } = buildCashCountLines({ cashAccountId: account.glAccountId, bookBalance, counted: roundMoney(input.counted), overShortAccountId: input.overShortAccountId });
  const number = await nextNumber(companyId, ...NUMBERING.CASH_COUNT, { date: date });
  const description = input.description?.trim() || (difference === 0 ? `Cash count ${account.name}: agrees` : `Cash count ${account.name}: ${difference > 0 ? "over" : "short"} ${Math.abs(difference)}`);
  const txn = await prisma.bankTransaction.create({
    data: {
      companyId,
      number,
      kind: "CASH_COUNT",
      financialAccountId: account.id,
      transactionDate: date,
      amount: Math.abs(difference),
      countedAmount: roundMoney(input.counted),
      bookAmount: bookBalance,
      description,
      lines: difference === 0 ? undefined : [{ accountId: input.overShortAccountId, amount: Math.abs(difference), description: difference > 0 ? "Cash over" : "Cash short" }],
      createdByErpUserId: actor.erpUserId,
    },
  });
  if (lines.length) {
    const journal = await postBanking(
      companyId,
      { journalDate: date, description, referenceNumber: number, currencyCode: explicitCurrency(account.currency), sourceDocumentType: "BankTransaction", sourceDocumentId: txn.id, sourceDocumentNumber: number, lines },
      actor,
    );
    await prisma.bankTransaction.update({ where: { id: txn.id }, data: { journalId: journal.id } });
  }
  await audit(companyId, actor, "POST", "BankTransaction", txn.id, { number, kind: "CASH_COUNT", counted: input.counted, bookBalance, difference });
  return getTransaction(companyId, txn.id);
}

type ReversalInput = { reason: string; reversalDate?: string | Date };

export function reverseTransaction(companyId: string, id: string, input: ReversalInput, actor: Actor = {}) {
  return inTransaction(() => reverseOnce(companyId, id, input, actor));
}

async function reverseOnce(companyId: string, id: string, input: ReversalInput, actor: Actor) {
  const txn = await prisma.bankTransaction.findFirst({ where: { id, companyId } });
  if (!txn) throw new Error("Transaction does not exist");
  if (txn.status === "REVERSED") throw new Error("Transaction is already reversed");
  if (!txn.journalId) throw new Error("This cash count posted nothing, so there is nothing to reverse");
  const reversalDate = startOfDay(input.reversalDate ?? new Date());
  if (reversalDate < txn.transactionDate) throw new Error("A reversal can't be dated before the transaction");
  // The conditional update row-locks the transaction, so a concurrent reversal waits and then finds it reversed.
  const claimed = await prisma.bankTransaction.updateMany({ where: { id, companyId, status: { not: "REVERSED" } }, data: { status: "REVERSED" } });
  if (!claimed.count) throw new Error("Transaction is already reversed");
  let reversalJournalId: string;
  if (txn.arReceiptId) {
    reversalJournalId = (await reverseReceipt(companyId, txn.arReceiptId, actor, { reason: input.reason, reversalDate })).journalId;
  } else if (txn.apPaymentId) {
    reversalJournalId = (await reversePayment(companyId, txn.apPaymentId, { reason: input.reason, reversalDate }, actor)).journalId;
  } else if (txn.arRefundId) {
    reversalJournalId = (await reverseRefund(companyId, txn.arRefundId, actor, { reason: input.reason, reversalDate })).journalId;
  } else {
    const original = await prisma.journal.findFirstOrThrow({ where: { id: txn.journalId, companyId }, include: { lines: { orderBy: { lineNumber: "asc" } } } });
    const lines = reverseJournalLines(linesInJournalCurrency(original.lines, Number(original.exchangeRate)));
    const journal = await postBanking(
      companyId,
      {
        journalDate: reversalDate,
        description: `Reverse ${txn.number}: ${input.reason}`,
        referenceNumber: txn.number,
        currencyCode: original.currencyCode,
        exchangeRate: Number(original.exchangeRate),
        sourceDocumentType: "BankTransactionReversal",
        sourceDocumentId: txn.id,
        sourceDocumentNumber: txn.number,
        lines,
      },
      actor,
    );
    reversalJournalId = journal.id;
  }
  // Payments in a reversed deposit are back in undeposited funds, ready for the right one.
  await prisma.arReceipt.updateMany({ where: { companyId, depositTransactionId: id }, data: { depositTransactionId: null } });
  await prisma.bankTransaction.update({
    where: { id },
    data: { status: "REVERSED", reversalJournalId, reversedAt: reversalDate, reversedByErpUserId: actor.erpUserId, reversalReason: input.reason },
  });
  await audit(companyId, actor, "REVERSE", "BankTransaction", id, { status: "REVERSED", reason: input.reason, journalId: reversalJournalId }, { status: "POSTED" });
  return getTransaction(companyId, id);
}

type TxnWithAccounts = Prisma.BankTransactionGetPayload<{ include: { financialAccount: true; counterAccount: true } }>;

async function serializeTransactions(companyId: string, rows: TxnWithAccounts[]) {
  const journalIds = rows.flatMap((r) => [r.journalId, r.reversalJournalId]).filter((x): x is string => !!x);
  const journals = await prisma.journal.findMany({ where: { companyId, id: { in: journalIds } }, select: { id: true, journalNumber: true } });
  const accountIds = [...new Set(rows.flatMap((r) => ((r.lines as Array<{ accountId: string }> | null) ?? []).map((l) => l.accountId)))];
  const accounts = await prisma.account.findMany({ where: { companyId, id: { in: accountIds } }, select: { id: true, code: true, name: true } });
  const receipts = await prisma.arReceipt.findMany({ where: { companyId, id: { in: rows.map((r) => r.arReceiptId).filter((x): x is string => !!x) } }, select: { id: true, receiptNumber: true } });
  const payments = await prisma.apPayment.findMany({ where: { companyId, id: { in: rows.map((r) => r.apPaymentId).filter((x): x is string => !!x) } }, select: { id: true, paymentNumber: true } });
  const number = (id: string | null) => journals.find((j) => j.id === id)?.journalNumber ?? null;
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    kind: r.kind,
    transferType: r.transferType,
    financialAccountId: r.financialAccountId,
    financialAccountName: r.financialAccount.name,
    financialAccountKind: r.financialAccount.kind,
    counterAccountId: r.counterFinancialAccountId,
    counterAccountName: r.counterAccount?.name ?? null,
    transactionDate: r.transactionDate,
    amount: money(r.amount),
    fee: money(r.fee),
    method: r.method,
    reference: r.reference,
    chequeNumber: r.chequeNumber,
    partyType: r.partyType,
    partyName: r.partyName,
    customerId: r.customerId,
    supplierId: r.supplierId,
    arReceiptId: r.arReceiptId,
    arReceiptNumber: receipts.find((x) => x.id === r.arReceiptId)?.receiptNumber ?? null,
    apPaymentId: r.apPaymentId,
    apPaymentNumber: payments.find((x) => x.id === r.apPaymentId)?.paymentNumber ?? null,
    description: r.description,
    countedAmount: r.countedAmount === null ? null : money(r.countedAmount),
    bookAmount: r.bookAmount === null ? null : money(r.bookAmount),
    lines: ((r.lines as Array<{ accountId: string; amount: number; description?: string | null }> | null) ?? []).map((l) => {
      const account = accounts.find((a) => a.id === l.accountId);
      return { accountId: l.accountId, accountCode: account?.code ?? null, accountName: account?.name ?? null, amount: l.amount, description: l.description ?? null };
    }),
    status: r.status,
    journalId: r.journalId,
    journalNumber: number(r.journalId),
    reversalJournalId: r.reversalJournalId,
    reversalJournalNumber: number(r.reversalJournalId),
    reversedAt: r.reversedAt,
    reversalReason: r.reversalReason,
    createdAt: r.createdAt,
  }));
}

export async function getTransaction(companyId: string, id: string) {
  const row = await prisma.bankTransaction.findFirst({ where: { id, companyId }, include: { financialAccount: true, counterAccount: true } });
  if (!row) throw new Error("Transaction does not exist");
  return (await serializeTransactions(companyId, [row]))[0];
}

export async function listTransactions(
  companyId: string,
  filter: { financialAccountId?: string; kind?: string; from?: string; to?: string; q?: string; page?: number; pageSize?: number } = {},
) {
  const kinds = filter.kind?.split(",").filter(Boolean) as BankTransactionKind[] | undefined;
  const where: Prisma.BankTransactionWhereInput = {
    companyId,
    ...(filter.financialAccountId ? { OR: [{ financialAccountId: filter.financialAccountId }, { counterFinancialAccountId: filter.financialAccountId }] } : {}),
    ...(kinds?.length ? { kind: { in: kinds } } : {}),
    ...(filter.from || filter.to ? { transactionDate: { ...(filter.from ? { gte: startOfDay(filter.from) } : {}), ...(filter.to ? { lte: endOfDay(filter.to) } : {}) } } : {}),
    ...(filter.q
      ? {
          AND: [
            {
              OR: [
                { number: { contains: filter.q, mode: "insensitive" } },
                { reference: { contains: filter.q, mode: "insensitive" } },
                { chequeNumber: { contains: filter.q, mode: "insensitive" } },
                { partyName: { contains: filter.q, mode: "insensitive" } },
                { description: { contains: filter.q, mode: "insensitive" } },
              ],
            },
          ],
        }
      : {}),
  };
  const { page, pageSize } = normalizePage(filter, { maxSize: 200 });
  const [total, rows, sums] = await Promise.all([
    prisma.bankTransaction.count({ where }),
    prisma.bankTransaction.findMany({ where, include: { financialAccount: true, counterAccount: true }, orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }], ...pageArgs({ page, pageSize }) }),
    prisma.bankTransaction.groupBy({ by: ["kind"], where: { ...where, status: "POSTED" }, _sum: { amount: true } }),
  ]);
  const sum = (k: BankTransactionKind[]) => roundMoney(sums.filter((s) => k.includes(s.kind)).reduce((t, s) => t + money(s._sum.amount), 0));
  return {
    page,
    pageSize,
    total,
    totals: { received: sum(["RECEIPT", "INTEREST"]), paid: sum(["PAYMENT", "BANK_CHARGE"]), transferred: sum(["TRANSFER"]) },
    rows: await serializeTransactions(companyId, rows),
  };
}

/* ── Cashbook, dashboard, cash position ─────────────────────────────── */

export async function clearedEntryIds(entryIds: string[]) {
  if (!entryIds.length) return new Set<string>();
  const rows = await prisma.bankMatchEntry.findMany({ where: { glEntryId: { in: entryIds } }, select: { glEntryId: true } });
  return new Set(rows.map((r) => r.glEntryId));
}

export async function cashbook(companyId: string, financialAccountId: string, range: { from?: string; to?: string } = {}) {
  const account = await loadFinancialAccount(companyId, financialAccountId);
  const now = new Date();
  const to = range.to ? endOfDay(range.to) : endOfDay(now);
  const from = range.from ? startOfDay(range.from) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  if (from > to) throw new Error("The start date is after the end date");
  const opening = await glBalance(companyId, account.glAccountId, new Date(from.getTime() - 1));
  const entries = await prisma.glEntry.findMany({
    where: { companyId, accountId: account.glAccountId, transactionDate: { gte: from, lte: to } },
    orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }],
    take: 5000,
  });
  const txns = await prisma.bankTransaction.findMany({
    where: { companyId, OR: [{ journalId: { in: entries.map((e) => e.journalId) } }, { reversalJournalId: { in: entries.map((e) => e.journalId) } }] },
    select: { id: true, number: true, kind: true, journalId: true, reversalJournalId: true, partyName: true },
  });
  const cleared = await clearedEntryIds(entries.map((e) => e.id));
  let running = opening;
  let receipts = 0;
  let payments = 0;
  let transfersIn = 0;
  let transfersOut = 0;
  const rows = entries.map((e) => {
    const debit = money(e.debit);
    const credit = money(e.credit);
    running = roundMoney(running + debit - credit);
    const txn = txns.find((t) => t.journalId === e.journalId || t.reversalJournalId === e.journalId);
    if (txn?.kind === "TRANSFER" && txn.journalId === e.journalId) {
      transfersIn += debit;
      transfersOut += credit;
    } else {
      receipts += debit;
      payments += credit;
    }
    return {
      id: e.id,
      date: e.transactionDate,
      journalId: e.journalId,
      journalNumber: e.journalNumber,
      reference: e.referenceNumber,
      description: e.description,
      sourceModule: e.sourceModule,
      sourceDocumentType: e.sourceDocumentType,
      transactionId: txn?.id ?? null,
      transactionNumber: txn?.number ?? null,
      transactionKind: txn?.kind ?? null,
      moneyIn: debit,
      moneyOut: credit,
      balance: running,
      cleared: cleared.has(e.id) || e.transactionDate < account.reconcileFrom,
    };
  });
  return {
    account: (await describeAccounts(companyId, [account]))[0],
    from: isoDay(from),
    to: isoDay(to),
    openingBalance: opening,
    receipts: roundMoney(receipts),
    payments: roundMoney(payments),
    transfersIn: roundMoney(transfersIn),
    transfersOut: roundMoney(transfersOut),
    closingBalance: running,
    rows,
  };
}

export async function bankingDashboard(companyId: string) {
  const accounts = await listFinancialAccounts(companyId);
  const glIds = accounts.map((a) => a.glAccountId);
  const today = startOfDay(new Date());
  const since = new Date(today.getTime() - 29 * DAY);
  const transferJournals = new Set(
    (await prisma.bankTransaction.findMany({ where: { companyId, kind: "TRANSFER", transactionDate: { gte: since } }, select: { journalId: true, reversalJournalId: true } }))
      .flatMap((t) => [t.journalId, t.reversalJournalId])
      .filter((x): x is string => !!x),
  );
  const recentEntries = glIds.length
    ? await prisma.glEntry.findMany({ where: { companyId, accountId: { in: glIds }, transactionDate: { gte: since } }, orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }] })
    : [];
  const flow = Array.from({ length: 30 }, (_, i) => ({ day: isoDay(new Date(since.getTime() + i * DAY)), moneyIn: 0, moneyOut: 0 }));
  for (const e of recentEntries) {
    if (transferJournals.has(e.journalId)) continue;
    const bucket = flow.find((f) => f.day === isoDay(e.transactionDate));
    if (!bucket) continue;
    bucket.moneyIn = roundMoney(bucket.moneyIn + money(e.debit));
    bucket.moneyOut = roundMoney(bucket.moneyOut + money(e.credit));
  }
  const todayFlow = flow[flow.length - 1];
  const byKind = (Object.keys(KIND_LABELS) as FinancialAccountKind[]).map((kind) => {
    const list = accounts.filter((a) => a.kind === kind);
    return { kind, count: list.length, balance: roundMoney(list.reduce((s, a) => s + a.balance, 0)) };
  });
  const defaults = await defaultsFor(companyId);
  const undepositedLinked = accounts.some((a) => a.glAccountId === defaults.undepositedFundsId);
  const pendingDeposits = defaults.undepositedFundsId && !undepositedLinked ? await glBalance(companyId, defaults.undepositedFundsId) : null;

  const bankLike = accounts.filter((a) => a.kind === "BANK" || a.kind === "MOBILE_MONEY");
  const uncleared = bankLike.length
    ? await prisma.glEntry.findMany({
        where: { companyId, OR: bankLike.map((a) => ({ accountId: a.glAccountId, transactionDate: { gte: a.reconcileFrom } })) },
        select: { id: true, debit: true, credit: true },
      })
    : [];
  const clearedIds = await clearedEntryIds(uncleared.map((e) => e.id));
  const open = uncleared.filter((e) => !clearedIds.has(e.id));
  const outstandingPayments = open.filter((e) => money(e.credit) > 0);
  const depositsInTransit = open.filter((e) => money(e.debit) > 0);

  const latest = glIds.length
    ? await prisma.glEntry.findMany({ where: { companyId, accountId: { in: glIds } }, orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }], take: 10 })
    : [];
  return {
    accounts,
    byKind,
    totalAvailable: roundMoney(accounts.reduce((s, a) => s + a.balance, 0)),
    receivedToday: todayFlow.moneyIn,
    paidToday: todayFlow.moneyOut,
    pendingDeposits,
    outstandingPayments: { count: outstandingPayments.length, amount: roundMoney(outstandingPayments.reduce((s, e) => s + money(e.credit), 0)) },
    depositsInTransit: { count: depositsInTransit.length, amount: roundMoney(depositsInTransit.reduce((s, e) => s + money(e.debit), 0)) },
    unmatchedStatementLines: accounts.reduce((s, a) => s + a.unmatchedStatementLines, 0),
    cashFlow: flow,
    recent: latest.map((e) => ({
      id: e.id,
      date: e.transactionDate,
      accountId: accounts.find((a) => a.glAccountId === e.accountId)?.id ?? null,
      accountName: accounts.find((a) => a.glAccountId === e.accountId)?.name ?? "",
      journalId: e.journalId,
      journalNumber: e.journalNumber,
      description: e.description,
      sourceModule: e.sourceModule,
      moneyIn: money(e.debit),
      moneyOut: money(e.credit),
    })),
  };
}

/**
 * Money the business has today: every ledger account that holds cash, whether or not it has been set up
 * under Banking. Amounts are in the functional currency, as the ledger carries them.
 */
export async function cashHeld(companyId: string) {
  const linked = await prisma.financialAccount.findMany({ where: { companyId }, select: { id: true, glAccountId: true, kind: true, name: true } });
  const byGl = new Map(linked.map((a) => [a.glAccountId, a]));
  const accounts = await prisma.account.findMany({
    where: { companyId, OR: [{ isCashAccount: true }, { id: { in: [...byGl.keys()] } }] },
    orderBy: { code: "asc" },
  });
  const sums = await prisma.glEntry.groupBy({
    by: ["accountId"],
    where: { companyId, accountId: { in: accounts.map((a) => a.id) }, transactionDate: { lte: endOfDay(new Date()) } },
    _sum: { debit: true, credit: true },
  });
  const balance = new Map(sums.map((s) => [s.accountId, roundMoney(money(s._sum.debit) - money(s._sum.credit))]));
  const rows = accounts
    .map((a) => {
      const own = byGl.get(a.id);
      return { glAccountId: a.id, code: a.code, name: own?.name ?? a.name, financialAccountId: own?.id ?? null, kind: own?.kind ?? null, balance: balance.get(a.id) ?? 0, isActive: a.isActive };
    })
    // The ledger carries spare cash accounts nobody has used; they would only pad the count.
    .filter((r) => r.balance !== 0 || (r.financialAccountId && r.isActive));
  return { total: roundMoney(rows.reduce((t, r) => t + r.balance, 0)), rows };
}

export async function cashPosition(companyId: string, asOf?: string) {
  const day = asOf ? startOfDay(asOf) : startOfDay(new Date());
  const accounts = await prisma.financialAccount.findMany({ where: { companyId }, orderBy: [{ kind: "asc" }, { name: "asc" }] });
  const rows: Array<{ id: string; kind: FinancialAccountKind; name: string; currency: string; isActive: boolean; opening: number; moneyIn: number; moneyOut: number; closing: number }> = [];
  for (const a of accounts) {
    const [opening, movement] = await Promise.all([
      glBalance(companyId, a.glAccountId, new Date(day.getTime() - 1)),
      prisma.glEntry.aggregate({ where: { companyId, accountId: a.glAccountId, transactionDate: { gte: day, lte: endOfDay(day) } }, _sum: { debit: true, credit: true } }),
    ]);
    const moneyIn = money(movement._sum.debit);
    const moneyOut = money(movement._sum.credit);
    if (!a.isActive && opening === 0 && moneyIn === 0 && moneyOut === 0) continue;
    rows.push({ id: a.id, kind: a.kind, name: a.name, currency: a.currency, isActive: a.isActive, opening, moneyIn, moneyOut, closing: roundMoney(opening + moneyIn - moneyOut) });
  }
  const total = (key: "opening" | "moneyIn" | "moneyOut" | "closing") => roundMoney(rows.reduce((s, r) => s + r[key], 0));
  return { asOf: isoDay(day), rows, totals: { opening: total("opening"), moneyIn: total("moneyIn"), moneyOut: total("moneyOut"), closing: total("closing") } };
}
