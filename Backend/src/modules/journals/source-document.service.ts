import type { AccountingCapability } from "@exceledge/accounting-domain";
import { HttpError } from "../../lib/http";
import { prisma } from "../../lib/prisma";

/** The documents a journal can come from, and where each is found. `path` is for documents shown on a page of their own. */
type Found = { id: string; number: string; journals: Array<string | null | undefined> };
type Where = { companyId: string; OR: Array<Record<string, unknown>> };
type Kind = {
  label: string;
  needs: AccountingCapability;
  /** The journal source types this document posts under. Its stock cost is posted under the same type plus "Cost". */
  types: string[];
  find: (where: Where) => Promise<Found[]>;
  /** Columns that hold a journal of the document. */
  journalColumns?: string[];
  /** The document's id in a system that sent it, such as an ERP sale. */
  external?: true;
  path?: (id: string) => string;
};

const pick = { take: 2 } as const;
export const DOCUMENT_KINDS = {
  INVOICE: { label: "Invoice", needs: "ar:view", types: ["ArInvoice", "ArInvoiceVoid", "ArInvoiceEdit", "Sale", "CustomerOpening", "OpenItemImport"], external: true, find: async (where) => (await prisma.arInvoice.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.invoiceNumber, journals: [d.journalId] })) },
  PAYMENT: { label: "Payment received", needs: "ar:view", types: ["ArReceipt", "ArReceiptReversal", "ArCreditApplication", "ArCreditApplicationReversal"], find: async (where) => (await prisma.arReceipt.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.receiptNumber, journals: [d.journalId] })) },
  CREDIT_NOTE: { label: "Credit note", needs: "ar:view", types: ["ArCreditNote", "ArWriteOff", "ArWriteOffReversal", "ArCreditApplication", "ArCreditApplicationReversal", "CustomerOpening", "OpenItemImport"], find: async (where) => (await prisma.arCreditNote.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.creditNoteNumber, journals: [d.journalId] })) },
  DEBIT_NOTE: { label: "Debit note", needs: "ar:view", types: ["ArDebitNote"], find: async (where) => (await prisma.arDebitNote.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.debitNoteNumber, journals: [d.journalId] })) },
  DEPOSIT: { label: "Customer deposit", needs: "ar:view", types: ["ArDeposit", "ArDepositRefund"], find: async (where) => (await prisma.arDeposit.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.depositNumber, journals: [d.journalId] })) },
  REFUND: { label: "Refund", needs: "ar:view", types: ["ArRefund", "ArRefundReversal"], path: () => "/sales/credits", find: async (where) => (await prisma.arRefund.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.refundNumber, journals: [d.journalId] })) },
  BILL: { label: "Bill", needs: "ap:view", types: ["ApBill", "ApBillVoid", "SupplierOpening", "OpenItemImport", "Expense"], journalColumns: ["journalId", "voidJournalId"], external: true, find: async (where) => (await prisma.apBill.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.billNumber, journals: [d.journalId, d.voidJournalId] })) },
  BILL_PAYMENT: { label: "Bill payment", needs: "ap:view", types: ["ApPayment", "ApPaymentReversal", "ApCreditApplication", "ApCreditApplicationReversal"], find: async (where) => (await prisma.apPayment.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.paymentNumber, journals: [d.journalId] })) },
  SUPPLIER_CREDIT: { label: "Supplier credit", needs: "ap:view", types: ["ApCreditNote", "SupplierOpening", "OpenItemImport"], find: async (where) => (await prisma.apCreditNote.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.creditNoteNumber, journals: [d.journalId] })) },
  SUPPLIER_DEBIT_NOTE: { label: "Supplier debit note", needs: "ap:view", types: ["ApDebitNote"], find: async (where) => (await prisma.apDebitNote.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.debitNoteNumber, journals: [d.journalId] })) },
  ADVANCE: { label: "Supplier advance", needs: "ap:view", types: ["ApAdvance", "ApAdvanceRefund"], find: async (where) => (await prisma.apAdvance.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.advanceNumber, journals: [d.journalId] })) },
  EXPENSE: { label: "Expense", needs: "expense:view", types: ["Expense", "ExpenseReversal"], journalColumns: ["journalId", "reversalJournalId"], external: true, find: async (where) => (await prisma.expense.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.number, journals: [d.journalId, d.reversalJournalId] })) },
  BANK: { label: "Bank transaction", needs: "bank:view", types: ["BankTransaction", "BankTransactionReversal"], journalColumns: ["journalId", "reversalJournalId"], find: async (where) => (await prisma.bankTransaction.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.number, journals: [d.journalId, d.reversalJournalId] })) },
  GOODS_RECEIVED: { label: "Goods received", needs: "inventory:view", types: ["ItemReceipt", "ItemReceiptVoid"], find: async (where) => (await prisma.itemReceipt.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.number, journals: [d.journalId] })) },
  STOCK_ADJUSTMENT: { label: "Stock adjustment", needs: "inventory:view", types: ["InventoryAdjustment"], path: () => "/inventory/adjustments", find: async (where) => (await prisma.inventoryAdjustment.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.number, journals: [d.journalId] })) },
  ASSET: { label: "Fixed asset", needs: "fa:view", types: ["FIXED_ASSET", "FA_DISPOSAL", "FA_IMPAIRMENT", "FA_REVALUATION", "FA_MAINTENANCE"], journalColumns: ["capitalizationJournalId", "disposalJournalId"], path: (id) => `/fixed-assets/${id}`, find: async (where) => (await prisma.fixedAsset.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.number, journals: [d.capitalizationJournalId, d.disposalJournalId] })) },
  TAX_PAYMENT: { label: "Tax payment", needs: "tax:view", types: ["TaxPayment", "TaxPaymentReversal"], journalColumns: ["journalId", "reversalJournalId"], path: () => "/tax/payments", find: async (where) => (await prisma.taxPayment.findMany({ where, ...pick })).map((d) => ({ id: d.id, number: d.number, journals: [d.journalId, d.reversalJournalId] })) },
} satisfies Record<string, Kind>;

export type DocumentKind = keyof typeof DOCUMENT_KINDS;
export const isDocumentKind = (k: string): k is DocumentKind => Object.prototype.hasOwnProperty.call(DOCUMENT_KINDS, k);
export type SourceDocument = { kind: DocumentKind; id: string; label: string; number: string; path?: string };

/** Journals made by a whole process rather than one document open the page of that process. */
const PROCESS: Record<string, { label: string; path: string }> = {
  FA_DEPRECIATION_RUN: { label: "Depreciation run", path: "/fixed-assets/depreciation" },
  YEAR_END_CLOSE: { label: "Year-end close", path: "/close" },
  RECURRING_JOURNAL: { label: "Recurring journal", path: "/accounting/recurring-transactions" },
};

type SourceKeys = { id: string; sourceDocumentType: string | null; sourceDocumentId: string | null; reversesJournalId?: string | null };

/**
 * The one document a journal came from, or null when it has none, has several (an opening balance entry covers many
 * customers) or the person may not see that kind.
 */
export async function sourceOf(companyId: string, journal: SourceKeys, can: (c: AccountingCapability) => boolean): Promise<SourceDocument | { label: string; path: string } | null> {
  const type = journal.sourceDocumentType?.replace(/Cost$/, "");
  if (!type) return null;
  if (PROCESS[type]) return PROCESS[type];
  // Using a deposit or an advance has its own record; the deposit or advance is the document people know.
  let sourceId = journal.sourceDocumentId;
  if (type.startsWith("ArDepositAllocation") || type === "ArDepositUnapply") {
    const a = sourceId ? await prisma.arDepositAllocation.findFirst({ where: { id: sourceId, deposit: { companyId } }, select: { depositId: true } }) : null;
    return a ? byId(companyId, "DEPOSIT", a.depositId, can) : null;
  }
  if (type.startsWith("ApAdvanceAllocation") || type === "ApAdvanceUnapply") {
    const a = sourceId ? await prisma.apAdvanceAllocation.findFirst({ where: { id: sourceId, advance: { companyId } }, select: { advanceId: true } }) : null;
    return a ? byId(companyId, "ADVANCE", a.advanceId, can) : null;
  }
  const journalIds = [journal.id, journal.reversesJournalId].filter((x): x is string => Boolean(x));
  const kinds = (Object.keys(DOCUMENT_KINDS) as DocumentKind[]).filter((k) => (DOCUMENT_KINDS[k] as Kind).types.includes(type));
  const found = (
    await Promise.all(
      kinds.map(async (kind) => {
        const k: Kind = DOCUMENT_KINDS[kind];
        const OR: Array<Record<string, unknown>> = [
          ...(k.journalColumns ?? ["journalId"]).map((c) => ({ [c]: { in: journalIds } })),
          ...(sourceId ? [{ id: sourceId }] : []),
          ...(sourceId && k.external ? [{ sourceDocumentType: type, sourceDocumentId: sourceId }] : []),
        ];
        return (await k.find({ companyId, OR })).map((d) => ({ kind, ...d }));
      }),
    )
  ).flat();
  const distinct = [...new Map(found.map((d) => [`${d.kind}:${d.id}`, d])).values()];
  if (distinct.length !== 1) return null;
  return present(distinct[0]!.kind, distinct[0]!, can);
}

function present(kind: DocumentKind, doc: Found, can: (c: AccountingCapability) => boolean): SourceDocument | null {
  const k: Kind = DOCUMENT_KINDS[kind];
  if (!can(k.needs)) return null;
  return { kind, id: doc.id, label: `${k.label} ${doc.number}`, number: doc.number, ...(k.path ? { path: k.path(doc.id) } : {}) };
}

async function byId(companyId: string, kind: DocumentKind, id: string, can: (c: AccountingCapability) => boolean) {
  const [doc] = await (DOCUMENT_KINDS[kind] as Kind).find({ companyId, OR: [{ id }] });
  return doc ? present(kind, doc, can) : null;
}

/** Every posted entry a document made: the document itself, its stock cost, corrections and reversals. */
export async function documentJournals(companyId: string, kind: DocumentKind, id: string) {
  const k: Kind = DOCUMENT_KINDS[kind];
  const [doc] = await k.find({ companyId, OR: [{ id }] });
  if (!doc) throw new HttpError(404, "Document not found");
  const ids = [id];
  if (kind === "INVOICE") {
    // An ERP sale's stock cost is filed under the sale's own id.
    const from = await prisma.arInvoice.findFirst({ where: { id, companyId }, select: { sourceDocumentType: true, sourceDocumentId: true } });
    if (from?.sourceDocumentType === "Sale" && from.sourceDocumentId) ids.push(from.sourceDocumentId);
  }
  // Types that name a customer or a batch, not this document.
  const own = k.types.filter((t) => !["CustomerOpening", "SupplierOpening", "OpenItemImport"].includes(t)).flatMap((t) => [t, `${t}Cost`]);
  const include = { lines: { orderBy: { lineNumber: "asc" as const }, include: { account: { select: { code: true, name: true } } } } };
  const direct = await prisma.journal.findMany({
    where: { companyId, status: { in: ["POSTED", "REVERSED"] }, OR: [{ id: { in: doc.journals.filter((x): x is string => Boolean(x)) } }, { sourceDocumentType: { in: own }, sourceDocumentId: { in: ids } }] },
    include,
  });
  const have = new Set(direct.map((j) => j.id));
  const undone = direct.map((j) => j.reversedJournalId).filter((x): x is string => Boolean(x) && !have.has(x!));
  const all = [...direct, ...(undone.length ? await prisma.journal.findMany({ where: { companyId, id: { in: undone } }, include }) : [])];
  return all
    .sort((a, b) => a.journalDate.getTime() - b.journalDate.getTime() || a.createdAt.getTime() - b.createdAt.getTime())
    .map((j) => ({
      id: j.id,
      number: j.journalNumber,
      date: j.journalDate,
      description: j.description,
      status: j.status,
      currency: j.currencyCode,
      exchangeRate: Number(j.exchangeRate),
      total: Number(j.totalDebit),
      lines: j.lines.map((l) => ({ code: l.account.code, name: l.account.name, description: l.description, debit: Number(l.debit), credit: Number(l.credit) })),
    }));
}
