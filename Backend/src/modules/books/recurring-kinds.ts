/**
 * What each recurring transaction type posts on its date. The template keeps what the form would have sent, without
 * dates, and every type is created through the same service its form uses, so rules, taxes, stock and journals match.
 */
import { z } from "zod";
import { documentLocation } from "../../lib/dimensions";
import { type Actor, HttpError } from "../../lib/http";
import { documentLines } from "../../lib/http-documents";
import { prisma } from "../../lib/prisma";
import * as ap from "../ap/ap.service";
import * as ar from "../ar/ar.service";
import * as banking from "../banking/banking.service";
import { createDocument, documentBody } from "../commercial/commercial.service";
import { createAndPostJournal } from "../journals/journal.service";

export type RecurringCapability = "ar:manage" | "ap:manage" | "journal:create" | "journal:post" | "bank:manage";
type Made = { id: string; number: string | null };
type Kind = {
  /** Needed by whoever saves the template, because it posts later without a person. */
  needs: RecurringCapability[];
  schema: z.ZodTypeAny;
  create: (companyId: string, payload: never, day: string, actor: Actor) => Promise<Made>;
};
const kind = <S extends z.ZodTypeAny>(needs: RecurringCapability[], schema: S, create: (companyId: string, payload: z.infer<S>, day: string, actor: Actor) => Promise<Made>): Kind => ({ needs, schema, create: create as Kind["create"] });

const DAY = 86_400_000;
const text = (max = 500) => z.string().trim().max(max).optional();
const money = z.number().positive().max(1e13);
const due = z.number().int().min(0).max(365).default(0);
const later = (day: string, days: number) => new Date(new Date(`${day}T00:00:00.000Z`).getTime() + days * DAY).toISOString().slice(0, 10);
const customer = { customerId: z.string("Choose a customer").min(1, "Choose a customer") };
const supplier = { supplierId: z.string("Choose a supplier").min(1, "Choose a supplier") };

const allocation = z.object({ accountId: z.string().min(1), amount: money, description: text(300), costCentre: text(80), project: text(80) });
const bankMoney = z.object({
  financialAccountId: z.string("Choose the bank account").min(1, "Choose the bank account"),
  lines: z.array(allocation).min(1, "Add at least one line").max(50),
  method: z.enum(["CASH", "BANK_TRANSFER", "MOBILE_MONEY", "CHEQUE", "EFT", "CARD", "OTHER"]).optional(),
  partyType: text(40),
  partyName: text(200),
  description: text(),
  ...documentLocation,
});
const commercial = documentBody.omit({ docDate: true, dueDate: true, expirationDate: true, number: true }).extend({ dueInDays: due.optional() });
const commercialKind = (slug: "delayed-charge" | "delayed-credit" | "purchase-order" | "estimate" | "sales-order", needs: RecurringCapability) =>
  kind([needs], commercial, async (companyId, { dueInDays, ...p }, day, actor) => {
    const doc = await createDocument(companyId, slug, documentBody.parse({ ...p, docDate: day, ...(dueInDays ? { dueDate: later(day, dueInDays) } : {}) }), actor);
    return { id: doc.id, number: doc.number };
  });

export const AUTOMATIC: Record<string, Kind> = {
  invoice: kind(["ar:manage"], z.object({ ...customer, lines: documentLines, description: text(1000), dueInDays: due, ...documentLocation }), async (companyId, { dueInDays, ...p }, day, actor) => {
    const doc = await ar.createInvoice(companyId, { ...p, invoiceDate: day, dueDate: later(day, dueInDays) }, actor);
    return { id: doc.id, number: doc.invoiceNumber };
  }),
  "sales-receipt": kind(
    ["ar:manage"],
    z.object({ ...customer, lines: documentLines, method: z.enum(["CASH", "BANK", "MOBILE_MONEY", "CARD", "CHEQUE", "ONLINE"]).optional(), financialAccountId: z.string().optional(), holdForDeposit: z.boolean().optional(), description: text(), ...documentLocation }),
    async (companyId, p, day, actor) => {
      const { invoice } = await ar.createSalesReceipt(companyId, { ...p, date: day }, actor);
      return { id: invoice.id, number: invoice.invoiceNumber };
    },
  ),
  "credit-note": kind(["ar:manage"], z.object({ ...customer, reason: z.string().min(1).max(300), description: text(), lines: documentLines, returnItems: z.boolean().optional(), ...documentLocation }), async (companyId, p, day, actor) => {
    const doc = await ar.createCreditNote(companyId, { ...p, noteDate: day }, actor);
    return { id: doc.id, number: doc.creditNoteNumber };
  }),
  "delayed-charge": commercialKind("delayed-charge", "ar:manage"),
  "delayed-credit": commercialKind("delayed-credit", "ar:manage"),
  bill: kind(["ap:manage"], z.object({ ...supplier, lines: documentLines, description: text(1000), dueInDays: due, ...documentLocation }), async (companyId, { dueInDays, ...p }, day, actor) => {
    const doc = await ap.createBill(companyId, { ...p, billDate: day, dueDate: later(day, dueInDays) }, actor);
    return { id: doc.id, number: doc.billNumber };
  }),
  "supplier-credit": kind(["ap:manage"], z.object({ ...supplier, reason: z.string().min(1).max(300), description: text(), lines: documentLines, ...documentLocation }), async (companyId, p, day, actor) => {
    const doc = await ap.createCreditNote(companyId, { ...p, noteDate: day }, actor);
    return { id: doc.id, number: doc.creditNoteNumber };
  }),
  "purchase-order": commercialKind("purchase-order", "ap:manage"),
  cheque: kind(["bank:manage"], bankMoney, async (companyId, p, day, actor) => banking.makePayment(companyId, { ...p, transactionDate: day }, actor)),
  "credit-card-credit": kind(["bank:manage"], bankMoney, async (companyId, p, day, actor) => banking.receiveMoney(companyId, { ...p, transactionDate: day }, actor)),
  "bank-deposit": kind(["bank:manage"], bankMoney, async (companyId, p, day, actor) => banking.receiveMoney(companyId, { ...p, transactionDate: day }, actor)),
  transfer: kind(["bank:manage"], z.object({ fromAccountId: z.string().min(1, "Choose the account to transfer from"), toAccountId: z.string().min(1, "Choose the account to transfer to"), amount: money, description: text() }), async (companyId, p, day, actor) =>
    banking.transferFunds(companyId, { ...p, transactionDate: day }, actor),
  ),
  journal: kind(
    ["journal:create", "journal:post"],
    z.object({
      description: text(1000),
      lines: z
        .array(z.object({ accountId: z.string().min(1), description: text(), debit: z.number().nonnegative(), credit: z.number().nonnegative(), costCentre: text(80), project: text(80), branchId: z.string().optional() }))
        .min(2, "A journal needs at least two lines")
        .refine((rows) => Math.abs(rows.reduce((s, l) => s + l.debit - l.credit, 0)) < 0.005, "Debits and credits must be equal"),
    }),
    async (companyId, p, day, actor) => {
      const j = await createAndPostJournal(companyId, { ...p, journalDate: day, journalType: "MANUAL" }, actor);
      return { id: j.id, number: j.journalNumber };
    },
  ),
};

/** Whoever the template names must belong to this company; the services check the rest when it runs. */
export async function assertTemplateParty(companyId: string, payload: unknown) {
  const p = (payload ?? {}) as { customerId?: string; supplierId?: string; financialAccountId?: string; fromAccountId?: string; toAccountId?: string };
  if (p.customerId && !(await prisma.customer.count({ where: { id: p.customerId, companyId } }))) throw new HttpError(400, "Choose a customer of this company");
  if (p.supplierId && !(await prisma.supplier.count({ where: { id: p.supplierId, companyId } }))) throw new HttpError(400, "Choose a supplier of this company");
  const banks = [p.financialAccountId, p.fromAccountId, p.toAccountId].filter(Boolean) as string[];
  if (banks.length && (await prisma.financialAccount.count({ where: { id: { in: banks }, companyId } })) !== new Set(banks).size) throw new HttpError(400, "Choose a bank or cash account of this company");
}
