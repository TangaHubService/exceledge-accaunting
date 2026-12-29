/**
 * The transaction lists behind the menu, and the search box. Each list is one SELECT giving every row the same columns,
 * so searching, tabs, sorting, paging, totals and export are written once and all run in the database.
 */
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { AccountingCapability } from "@exceledge/accounting-domain";
import { expensePrefs, timePrefs } from "../../lib/company-settings";
import { HttpError } from "../../lib/http";
import { pageArgs, pageResult, type PageRequest } from "../../lib/pagination";
import { prisma } from "../../lib/prisma";
import { isPracticeId } from "../../lib/practice";
import type { ReportDocument } from "../../lib/report-export";

const sql = Prisma.sql;
type Sql = Prisma.Sql;

/** Overdue is judged on the date in Rwanda, not the server's. */
const TODAY = sql`(now() at time zone 'Africa/Kigali')::date`;

type Tab = { key: string; label: string; where: Sql };
type ListDef = {
  title: string;
  needs: AccountingCapability;
  kinds: Record<string, string>;
  tabs: Tab[];
  /** The other party, and what `open` means, for the column headings and the export. */
  party: string;
  open?: string;
  due?: string;
  source: (companyId: string, base: string) => Promise<Sql> | Sql;
};

const ALL: Tab = { key: "all", label: "All", where: sql`true` };
const REVERSED: Tab = { key: "reversed", label: "Reversed", where: sql`status = 'REVERSED'` };

/** Estimates, orders and delayed charges share one table. */
const commercial = (companyId: string, kinds: string[]) => sql`
  SELECT d.id, d.kind::text AS kind, d.number, d."docDate" AS date, COALESCE(d."expirationDate", d."dueDate") AS due, COALESCE(d."customerId", d."supplierId") AS party_id, d."partyName" AS party,
         COALESCE(d.memo, '') AS memo, d.status::text AS status, d.currency, d."exchangeRate" AS rate, d.total AS amount,
         CASE WHEN d.status::text IN ('PENDING','ACCEPTED','OPEN','PARTIALLY_RECEIVED','RECEIVED','PENDING_APPROVAL') THEN d.total ELSE 0 END AS open, d."createdAt" AS created
  FROM commercial_documents d WHERE d."companyId" = ${companyId} AND d.kind::text IN (${Prisma.join(kinds)})`;

const invoices = (companyId: string, receiptsOnly = false) => sql`
  SELECT i.id, CASE WHEN i."isSalesReceipt" THEN 'SALES_RECEIPT' ELSE 'INVOICE' END AS kind, i."invoiceNumber" AS number, i."invoiceDate" AS date, i."dueDate" AS due, i."customerId" AS party_id, c.name AS party,
         COALESCE(i.description, '') AS memo, i.status::text AS status, i.currency, i."exchangeRate" AS rate, i.gross AS amount,
         CASE WHEN i.status = 'POSTED' THEN i.gross - i."amountPaid" - i."amountCredited" ELSE 0 END AS open, i."createdAt" AS created
  FROM ar_invoices i JOIN customers c ON c.id = i."customerId" WHERE i."companyId" = ${companyId} ${receiptsOnly ? sql`AND i."isSalesReceipt"` : Prisma.empty}`;

const bills = (companyId: string) => sql`
  SELECT b.id, 'BILL' AS kind, b."billNumber" AS number, b."billDate" AS date, b."dueDate" AS due, b."supplierId" AS party_id, s.name AS party,
         concat_ws(' · ', NULLIF(b."supplierInvoiceNumber", ''), NULLIF(b.description, ''), NULLIF(array_to_string(b.tags, ' '), '')) AS memo, b.status::text AS status, b.currency, b."exchangeRate" AS rate, b.gross AS amount,
         CASE WHEN b.status = 'POSTED' THEN b.gross - b."amountPaid" - b."amountCredited" ELSE 0 END AS open, b."createdAt" AS created
  FROM ap_bills b JOIN suppliers s ON s.id = b."supplierId" WHERE b."companyId" = ${companyId}`;

const payments = (companyId: string) => sql`
  SELECT r.id, 'PAYMENT' AS kind, r."receiptNumber" AS number, r."receiptDate" AS date, NULL::timestamp AS due, r."customerId" AS party_id, c.name AS party,
         concat_ws(' · ', initcap(replace(r.method::text, '_', ' ')), NULLIF(r.reference, ''), NULLIF(r.description, '')) AS memo, r.status::text AS status, r.currency, r."exchangeRate" AS rate, r.amount,
         CASE WHEN r.status = 'POSTED' THEN r.unallocated ELSE 0 END AS open, r."createdAt" AS created
  FROM ar_receipts r JOIN customers c ON c.id = r."customerId" WHERE r."companyId" = ${companyId}
  UNION ALL
  SELECT d.id, 'DEPOSIT', d."depositNumber", d."depositDate", NULL, d."customerId", c.name,
         concat_ws(' · ', initcap(replace(d.method::text, '_', ' ')), NULLIF(d.reference, ''), NULLIF(d.description, '')), d.status::text, d.currency, d."exchangeRate", d.amount,
         CASE WHEN d.status = 'POSTED' THEN d.remaining ELSE 0 END, d."createdAt"
  FROM ar_deposits d JOIN customers c ON c.id = d."customerId" WHERE d."companyId" = ${companyId}`;

const credits = (companyId: string, base: string) => sql`
  SELECT n.id, CASE WHEN n.kind = 'WRITE_OFF' THEN 'WRITE_OFF' ELSE 'CREDIT_NOTE' END AS kind, n."creditNoteNumber" AS number, n."noteDate" AS date, NULL::timestamp AS due, n."customerId" AS party_id, c.name AS party,
         n.reason AS memo, n.status::text AS status, n.currency, n."exchangeRate" AS rate, n.gross AS amount, CASE WHEN n.status = 'POSTED' THEN n.unapplied ELSE 0 END AS open, n."createdAt" AS created
  FROM ar_credit_notes n JOIN customers c ON c.id = n."customerId" WHERE n."companyId" = ${companyId}
  UNION ALL
  SELECT f.id, 'REFUND', f."refundNumber", f."refundDate", NULL, f."customerId", c.name, COALESCE(f.description, ''), f.status::text, ${base}, 1, f.amount, 0, f."createdAt"
  FROM ar_refunds f JOIN customers c ON c.id = f."customerId" WHERE f."companyId" = ${companyId}`;

const supplierCredits = (companyId: string) => sql`
  SELECT n.id, 'CREDIT_NOTE' AS kind, n."creditNoteNumber" AS number, n."noteDate" AS date, NULL::timestamp AS due, n."supplierId" AS party_id, s.name AS party,
         concat_ws(' · ', NULLIF(n."supplierReference", ''), n.reason) AS memo, n.status::text AS status, n.currency, n."exchangeRate" AS rate, n.gross AS amount,
         CASE WHEN n.status = 'POSTED' THEN n.unapplied ELSE 0 END AS open, n."createdAt" AS created
  FROM ap_credit_notes n JOIN suppliers s ON s.id = n."supplierId" WHERE n."companyId" = ${companyId}`;

const itemReceipts = (companyId: string, base: string) => sql`
  SELECT r.id, 'ITEM_RECEIPT' AS kind, r.number, r."receiptDate" AS date, NULL::timestamp AS due, r."supplierId" AS party_id, s.name AS party, concat_ws(' · ', o.number, NULLIF(r.memo, '')) AS memo,
         r.status::text AS status, ${base} AS currency, 1::numeric AS rate, r.value AS amount, CASE WHEN r.status = 'RECEIVED' THEN r.value ELSE 0 END AS open, r."createdAt" AS created
  FROM item_receipts r JOIN suppliers s ON s.id = r."supplierId" LEFT JOIN commercial_documents o ON o.id = r."purchaseOrderId" WHERE r."companyId" = ${companyId}`;

const adjustments = (companyId: string, base: string) => sql`
  SELECT a.id, a.type::text AS kind, a.number, a."adjustmentDate" AS date, NULL::timestamp AS due, NULL::text AS party_id, a.reason AS party, COALESCE(a.memo, '') AS memo,
         a.status::text AS status, ${base} AS currency, 1::numeric AS rate, a.value AS amount, 0::numeric AS open, a."createdAt" AS created
  FROM inventory_adjustments a WHERE a."companyId" = ${companyId}`;

/** What could still be put on a customer's invoice. Follows the same settings and rules as the invoice screen. */
async function unbilled(companyId: string, base: string) {
  const [time, costs] = await Promise.all([timePrefs(companyId), expensePrefs(companyId)]);
  const parts = [
    sql`SELECT d.id, d.kind::text AS kind, d.number, d."docDate" AS date, NULL::timestamp AS due, d."customerId" AS party_id, d."partyName" AS party, COALESCE(d.memo, '') AS memo, 'UNBILLED' AS status, d.currency, d."exchangeRate" AS rate,
               CASE WHEN d.kind = 'DELAYED_CREDIT' THEN -d.total ELSE d.total END AS amount, CASE WHEN d.kind = 'DELAYED_CREDIT' THEN -d.total ELSE d.total END AS open, d."createdAt" AS created
        FROM commercial_documents d WHERE d."companyId" = ${companyId} AND d.kind::text IN ('DELAYED_CHARGE','DELAYED_CREDIT') AND d.status = 'OPEN'`,
  ];
  if (time.billable)
    parts.push(sql`SELECT t.id, 'TIME', '', t."activityDate", NULL, t."customerId", c.name, concat_ws(' · ', t."personName", COALESCE(i.name, t.service), floor(t."durationMinutes" / 60) || ':' || lpad((t."durationMinutes" % 60)::text, 2, '0'), NULLIF(t.notes, '')),
               'UNBILLED', ${base}, 1, round(COALESCE(t."hourlyRate", 0) * t."durationMinutes" / 60, 2), round(COALESCE(t."hourlyRate", 0) * t."durationMinutes" / 60, 2), t."createdAt"
        FROM time_activities t JOIN customers c ON c.id = t."customerId" LEFT JOIN inventory_items i ON i.id = t."itemId"
        WHERE t."companyId" = ${companyId} AND t.billable AND t."billedInvoiceId" IS NULL`);
  if (costs.billable)
    parts.push(sql`SELECT l.id, 'COST', b."billNumber", b."billDate", NULL, l."customerId", c.name, concat_ws(' · ', s.name, l.description), 'UNBILLED', b.currency, b."exchangeRate", l.net, l.net, b."createdAt"
        FROM ap_bill_lines l JOIN ap_bills b ON b.id = l."billId" JOIN customers c ON c.id = l."customerId" JOIN suppliers s ON s.id = b."supplierId"
        WHERE b."companyId" = ${companyId} AND b.status = 'POSTED' AND l.billable AND l."billedInvoiceId" IS NULL`);
  return Prisma.join(parts, " UNION ALL ");
}

const statementLines = (companyId: string) => sql`
  SELECT l.id, CASE WHEN l.amount < 0 THEN 'MONEY_OUT' ELSE 'MONEY_IN' END AS kind, COALESCE(l.reference, l."chequeNumber", '') AS number, l."transactionDate" AS date, NULL::timestamp AS due, l."financialAccountId" AS party_id, f.name AS party,
         l.description AS memo, 'TO_MATCH' AS status, f.currency, 1::numeric AS rate, l.amount, l.amount AS open, l."createdAt" AS created
  FROM bank_statement_lines l JOIN financial_accounts f ON f.id = l."financialAccountId" WHERE l."companyId" = ${companyId} AND l."matchId" IS NULL`;

const SENT: Tab[] = [
  { key: "open", label: "Open", where: sql`status IN ('PENDING','ACCEPTED','OPEN')` },
  { key: "invoiced", label: "Invoiced", where: sql`status = 'CONVERTED'` },
  { key: "closed", label: "Closed", where: sql`status IN ('DECLINED','CLOSED','VOID')` },
];

export const LISTS: Record<string, ListDef> = {
  estimates: { title: "Estimates", needs: "ar:view", kinds: { ESTIMATE: "Estimate", SALES_ORDER: "Sales order", PROPOSAL: "Proposal" }, tabs: [ALL, ...SENT], party: "Customer", due: "Valid until", source: (c) => commercial(c, ["ESTIMATE", "SALES_ORDER", "PROPOSAL"]) },
  "sales-receipts": { title: "Sales receipts", needs: "ar:view", kinds: { SALES_RECEIPT: "Sales receipt" }, tabs: [ALL, { key: "posted", label: "Paid", where: sql`status = 'POSTED'` }, REVERSED], party: "Customer", source: (c) => invoices(c, true) },
  "payments-received": { title: "Payments received", needs: "ar:view", kinds: { PAYMENT: "Payment", DEPOSIT: "Advance payment" }, tabs: [ALL, { key: "unapplied", label: "Not yet used", where: sql`open > 0` }, { key: "applied", label: "Fully used", where: sql`status = 'POSTED' AND open = 0` }, REVERSED], party: "Customer", open: "Not yet used", source: payments },
  "customer-credits": { title: "Credit notes and refunds", needs: "ar:view", kinds: { CREDIT_NOTE: "Credit note", REFUND: "Refund", WRITE_OFF: "Bad debt written off" }, tabs: [ALL, { key: "available", label: "Still to use", where: sql`open > 0` }, REVERSED], party: "Customer", open: "Still to use", source: credits },
  bills: {
    title: "Bills", needs: "ap:view", kinds: { BILL: "Bill" }, party: "Supplier", open: "Still owed", due: "Due date",
    tabs: [
      { key: "unpaid", label: "Unpaid", where: sql`open > 0` },
      { key: "due-soon", label: "Due in 7 days", where: sql`open > 0 AND due::date BETWEEN ${TODAY} AND ${TODAY} + 7` },
      { key: "overdue", label: "Overdue", where: sql`open > 0 AND due::date < ${TODAY}` },
      { key: "approval", label: "Waiting for approval", where: sql`status = 'PENDING_APPROVAL'` },
      { key: "paid", label: "Paid", where: sql`status = 'POSTED' AND open <= 0` },
      ALL,
    ],
    source: bills,
  },
  "bill-payments": { title: "Bill payments", needs: "ap:view", kinds: { BILL_PAYMENT: "Bill payment" }, tabs: [ALL, { key: "unapplied", label: "Not yet used", where: sql`open > 0` }, REVERSED], party: "Supplier", open: "Not yet used", source: (c) => billPayments(c) },
  "purchase-orders": { title: "Purchase orders", needs: "ap:view", kinds: { PURCHASE_ORDER: "Purchase order" }, tabs: [ALL, { key: "open", label: "Open", where: sql`status IN ('PENDING_APPROVAL','OPEN','PARTIALLY_RECEIVED','RECEIVED')` }, { key: "billed", label: "Billed", where: sql`status = 'CONVERTED'` }, { key: "closed", label: "Closed", where: sql`status IN ('CLOSED','VOID','DECLINED')` }], party: "Supplier", due: "Expected by", source: (c) => commercial(c, ["PURCHASE_ORDER"]) },
  "goods-received": { title: "Goods received", needs: "ap:view", kinds: { ITEM_RECEIPT: "Goods received" }, tabs: [ALL, { key: "waiting", label: "Waiting for the bill", where: sql`status = 'RECEIVED'` }, { key: "billed", label: "Billed", where: sql`status = 'BILLED'` }, { key: "void", label: "Cancelled", where: sql`status = 'VOID'` }], party: "Supplier", open: "Not yet billed", source: itemReceipts },
  "supplier-credits": { title: "Supplier credits", needs: "ap:view", kinds: { CREDIT_NOTE: "Supplier credit" }, tabs: [ALL, { key: "available", label: "Still to use", where: sql`open > 0` }, REVERSED], party: "Supplier", open: "Still to use", source: supplierCredits },
  "stock-adjustments": { title: "Stock adjustments", needs: "inventory:view", kinds: { QUANTITY: "Quantity", VALUE: "Value" }, tabs: [ALL, { key: "approval", label: "Waiting for approval", where: sql`status = 'PENDING_APPROVAL'` }, { key: "posted", label: "Posted", where: sql`status = 'POSTED'` }, { key: "rejected", label: "Rejected", where: sql`status = 'REJECTED'` }], party: "Reason", source: adjustments },
  unbilled: { title: "Unbilled time and costs", needs: "ar:view", kinds: { TIME: "Time", COST: "Cost", DELAYED_CHARGE: "Delayed charge", DELAYED_CREDIT: "Delayed credit" }, tabs: [ALL], party: "Customer", source: unbilled },
  "to-match": { title: "Match transactions", needs: "bank:view", kinds: { MONEY_IN: "Money in", MONEY_OUT: "Money out" }, tabs: [ALL], party: "Account", source: statementLines },
};

const SORTS = { date: sql`date`, number: sql`number`, party: sql`lower(party)`, amount: sql`amount * rate`, open: sql`open * rate`, status: sql`status`, due: sql`due` } as const;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a yyyy-mm-dd date").refine((v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v), "That date does not exist");
export const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  tab: z.string().max(40).optional(),
  kind: z.string().max(40).optional(),
  party: z.string().max(64).optional(),
  from: day.optional(),
  to: day.optional(),
  sort: z.enum(["date", "number", "party", "amount", "open", "status", "due"]).default("date"),
  dir: z.enum(["asc", "desc"]).default("desc"),
});
export type ListQuery = z.infer<typeof listQuery>;

export type ListRow = {
  id: string; kind: string; number: string; date: Date; due: Date | null; partyId: string | null; party: string; memo: string; status: string; currency: string; amount: number; open: number;
};
type RawRow = Omit<ListRow, "partyId" | "amount" | "open"> & { party_id: string | null; amount: Prisma.Decimal; open: Prisma.Decimal };

export function listDef(name: string) {
  const def = Object.hasOwn(LISTS, name) ? LISTS[name] : undefined;
  if (!def) throw new HttpError(404, "Unknown list");
  return def;
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

/** Words match the number, the name or the note; a figure such as 118,000 also matches the amount. */
function matches(q: string): Sql {
  const n = q.replace(/[,\s]/g, "");
  const amount = /^\d{1,14}(\.\d{1,4})?$/.test(n) ? sql` OR abs(amount) = ${n}::numeric` : Prisma.empty;
  return sql`(number ILIKE ${like(q)} OR party ILIKE ${like(q)} OR memo ILIKE ${like(q)}${amount})`;
}

const baseCurrency = async (companyId: string) => (await prisma.currencySettings.findUnique({ where: { companyId }, select: { functionalCurrency: true } }))?.functionalCurrency ?? "RWF";
const toRow = ({ party_id, ...r }: RawRow): ListRow => ({ ...r, partyId: party_id, amount: Number(r.amount), open: Number(r.open) });
const COLUMNS = sql`id, kind, number, date, due, party_id, party, memo, status, currency, amount, open`;

export async function readList(companyId: string, name: string, query: ListQuery, page: PageRequest) {
  const def = listDef(name);
  const base = await baseCurrency(companyId);
  const source = await def.source(companyId, base);
  const tab = query.tab ? def.tabs.find((t) => t.key === query.tab) : def.tabs[0];
  if (!tab) throw new HttpError(400, "Unknown tab");
  if (query.kind && !def.kinds[query.kind]) throw new HttpError(400, "Unknown type");
  const filters = [
    sql`true`,
    ...(query.q ? [matches(query.q)] : []),
    ...(query.kind ? [sql`kind = ${query.kind}`] : []),
    ...(query.party ? [sql`party_id = ${query.party}`] : []),
    ...(query.from ? [sql`date >= ${query.from}::date`] : []),
    ...(query.to ? [sql`date < ${query.to}::date + 1`] : []),
  ];
  const where = Prisma.join(filters, " AND ");
  const { skip, take } = pageArgs(page);
  const direction = query.dir === "asc" ? sql`ASC NULLS LAST` : sql`DESC NULLS LAST`;
  const [rows, [summary]] = await Promise.all([
    prisma.$queryRaw<RawRow[]>`WITH list AS (${source}) SELECT ${COLUMNS} FROM list WHERE ${where} AND ${tab.where} ORDER BY ${SORTS[query.sort]} ${direction}, created DESC, id LIMIT ${take} OFFSET ${skip}`,
    prisma.$queryRaw<Array<{ total: bigint; amount: Prisma.Decimal | null; open: Prisma.Decimal | null; counts: number[] }>>`
      WITH list AS (${source}), found AS (SELECT * FROM list WHERE ${where})
      SELECT count(*) FILTER (WHERE ${tab.where}) AS total,
             round(sum(amount * rate) FILTER (WHERE ${tab.where} AND status NOT IN ('REVERSED','VOID','DECLINED','REJECTED')), 2) AS amount,
             round(sum(open * rate) FILTER (WHERE ${tab.where}), 2) AS open,
             ARRAY[${Prisma.join(def.tabs.map((t) => sql`(count(*) FILTER (WHERE ${t.where}))::int`))}] AS counts
      FROM found`,
  ]);
  return {
    ...pageResult(rows.map(toRow), Number(summary.total), page),
    /** In the company's own currency; reversed and cancelled documents are left out. */
    totals: { currency: base, amount: Number(summary.amount ?? 0), open: Number(summary.open ?? 0) },
    tabs: def.tabs.map((t, i) => ({ key: t.key, label: t.label, count: summary.counts[i] })),
    kinds: def.kinds,
    columns: { party: def.party, open: def.open ?? null, due: def.due ?? null },
    title: def.title,
  };
}

export const EXPORT_LIMIT = 10_000;

export async function exportList(companyId: string, name: string, query: ListQuery): Promise<ReportDocument> {
  const list = await readList(companyId, name, query, { page: 1, pageSize: EXPORT_LIMIT });
  const { due, open, party } = list.columns;
  const period = [query.from && `from ${query.from}`, query.to && `to ${query.to}`].filter(Boolean).join(" ");
  return {
    title: list.title,
    subtitle: period || undefined,
    filename: name,
    landscape: true,
    sections: [
      {
        columns: [
          { key: "date", header: "Date", type: "date" },
          { key: "kind", header: "Type", width: 16 },
          { key: "number", header: "Number", width: 16 },
          { key: "party", header: party, width: 28 },
          { key: "memo", header: "Details", width: 34 },
          ...(due ? [{ key: "due", header: due, type: "date" as const }] : []),
          { key: "status", header: "Status", width: 14 },
          { key: "currency", header: "Currency", width: 9 },
          { key: "amount", header: "Amount", type: "money" },
          ...(open ? [{ key: "open", header: open, type: "money" as const }] : []),
        ],
        rows: list.rows.map((r) => ({ ...r, kind: list.kinds[r.kind] ?? r.kind, status: r.status.charAt(0) + r.status.slice(1).toLowerCase().replace(/_/g, " ") })),
        totals: { kind: `Total in ${list.totals.currency}`, currency: list.totals.currency, amount: list.totals.amount, open: list.totals.open },
      },
    ],
    notes: [
      "The total leaves out reversed and cancelled documents.",
      ...(list.total > EXPORT_LIMIT ? [`Only the first ${EXPORT_LIMIT} of ${list.total} rows are here. Choose a shorter period for the rest.`] : []),
    ],
  };
}

/* ── Search ─────────────────────────────────────────────────────────────── */

type Can = (capability: AccountingCapability) => boolean;

const expenses = (companyId: string, base: string) => sql`
  SELECT e.id, 'EXPENSE' AS kind, e.number, e."expenseDate" AS date, NULL::timestamp AS due, NULL::text AS party_id, '' AS party, COALESCE(e.description, '') AS memo, e.status::text AS status, ${base} AS currency, 1::numeric AS rate, e."grossAmount" AS amount, 0::numeric AS open, e."createdAt" AS created
  FROM expenses e WHERE e."companyId" = ${companyId}`;
const journals = (companyId: string, base: string) => sql`
  SELECT j.id, 'JOURNAL' AS kind, j."journalNumber" AS number, j."journalDate" AS date, NULL::timestamp AS due, NULL::text AS party_id, '' AS party, COALESCE(j.description, '') AS memo, j.status::text AS status, ${base} AS currency, 1::numeric AS rate, j."totalDebit" AS amount, 0::numeric AS open, j."createdAt" AS created
  FROM journals j WHERE j."companyId" = ${companyId} AND j."journalType"::text = 'MANUAL'`;
const billPayments = (companyId: string) => sql`
  SELECT p.id, 'BILL_PAYMENT' AS kind, p."paymentNumber" AS number, p."paymentDate" AS date, NULL::timestamp AS due, p."supplierId" AS party_id, s.name AS party, concat_ws(' · ', NULLIF(p.reference, ''), NULLIF(p.description, '')) AS memo, p.status::text AS status, p.currency, p."exchangeRate" AS rate, p.amount, CASE WHEN p.status = 'POSTED' THEN p.unallocated ELSE 0 END AS open, p."createdAt" AS created
  FROM ap_payments p JOIN suppliers s ON s.id = p."supplierId" WHERE p."companyId" = ${companyId}`;

/** Which list each kind of result opens in; the two kinds of credit note need telling apart. */
const SEARCHED: Array<{ list: string; needs: AccountingCapability; source: (companyId: string, base: string) => Sql }> = [
  { list: "invoices", needs: "ar:view", source: (c) => invoices(c) },
  { list: "estimates", needs: "ar:view", source: (c) => commercial(c, ["ESTIMATE", "SALES_ORDER", "PROPOSAL"]) },
  { list: "payments-received", needs: "ar:view", source: payments },
  { list: "customer-credits", needs: "ar:view", source: credits },
  { list: "bills", needs: "ap:view", source: bills },
  { list: "bill-payments", needs: "ap:view", source: billPayments },
  { list: "purchase-orders", needs: "ap:view", source: (c) => commercial(c, ["PURCHASE_ORDER"]) },
  { list: "goods-received", needs: "ap:view", source: itemReceipts },
  { list: "supplier-credits", needs: "ap:view", source: supplierCredits },
  { list: "expenses", needs: "expense:view", source: expenses },
  { list: "journals", needs: "journal:view", source: journals },
  { list: "stock-adjustments", needs: "inventory:view", source: adjustments },
];

/** Names, document numbers and amounts, limited to what the person may open. */
export async function search(companyId: string, text: string, can: Can) {
  const q = text.trim();
  if (q.length < 2) return { customers: [], suppliers: [], items: [], documents: [] };
  const base = await baseCurrency(companyId);
  const contains = { contains: q, mode: "insensitive" as const };
  const sources = SEARCHED.filter((s) => can(s.needs));
  const [customers, suppliers, items, documents] = await Promise.all([
    can("ar:view") ? prisma.customer.findMany({ where: { companyId, OR: [{ name: contains }, { code: contains }, { email: contains }, { telephone: contains }, { mobile: contains }, { tin: contains }] }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" }, take: 5 }) : [],
    can("ap:view") ? prisma.supplier.findMany({ where: { companyId, OR: [{ name: contains }, { code: contains }, { email: contains }, { telephone: contains }, { mobile: contains }, { tin: contains }] }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" }, take: 5 }) : [],
    can("inventory:view") ? prisma.inventoryItem.findMany({ where: { companyId, OR: [{ name: contains }, { sku: contains }] }, select: { id: true, name: true, sku: true }, orderBy: { name: "asc" }, take: 5 }) : [],
    sources.length
      ? prisma.$queryRaw<Array<RawRow & { list: string }>>`WITH list AS (${Prisma.join(sources.map((s) => sql`SELECT ${s.list} AS list, x.* FROM (${s.source(companyId, base)}) x`), " UNION ALL ")})
          SELECT list, ${COLUMNS} FROM list WHERE ${matches(q)} ORDER BY (lower(number) = lower(${q})) DESC, date DESC, created DESC LIMIT 12`
      : [],
  ]);
  return { customers, suppliers, items, documents: documents.map(({ list, ...r }) => ({ list, ...toRow(r) })) };
}

/** The three numbers the menu shows: only things waiting for someone. */
export async function menuCounts(companyId: string, can: Can) {
  const [approvals, failed, receipts, toMatch] = await Promise.all([
    can("journal:view") ? prisma.approvalRequest.count({ where: { companyId, status: "PENDING" } }) : 0,
    can("exceptions:view") ? prisma.postingException.count({ where: { companyId, status: "OPEN" } }) : 0,
    can("expense:view") ? prisma.receiptInboxItem.count({ where: { companyId, status: "NEW" } }) : 0,
    can("bank:view") ? prisma.bankStatementLine.count({ where: { companyId, matchId: null } }) : 0,
  ]);
  return { approvals: approvals + failed, receipts, toMatch };
}

/** The companies the signed-in person can switch to: the ERP organisations in their sign-in that have books here. */
export async function myCompanies(companyId: string, organizationIds: number[]) {
  const rows = await prisma.company.findMany({
    where: { isActive: true, OR: [{ id: companyId }, { externalErpOrganizationId: { in: organizationIds.map(String) } }] },
    select: { id: true, name: true, externalErpOrganizationId: true, profile: { select: { tradingName: true, registeredName: true } } },
    orderBy: { name: "asc" },
  });
  return rows.filter((r) => !isPracticeId(r.externalErpOrganizationId)).map((r) => ({ organizationId: Number(r.externalErpOrganizationId), name: r.profile?.tradingName || r.profile?.registeredName || r.name || `Company ${r.externalErpOrganizationId}`, current: r.id === companyId }));
}

/** What a new company still has to do, and whether the books run out before the year does. */
export async function gettingStarted(companyId: string) {
  const soon = new Date(Date.now() + 60 * 86_400_000);
  const [profile, account, item, customer, invoice, bill, activation, last] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { companyId }, select: { taxIdentificationNumber: true } }),
    prisma.financialAccount.findFirst({ where: { companyId }, select: { id: true } }),
    prisma.inventoryItem.findFirst({ where: { companyId }, select: { id: true } }),
    prisma.customer.findFirst({ where: { companyId }, select: { id: true } }),
    prisma.arInvoice.findFirst({ where: { companyId }, select: { id: true } }),
    prisma.apBill.findFirst({ where: { companyId }, select: { id: true } }),
    prisma.accountingActivation.findUnique({ where: { companyId }, select: { status: true } }),
    prisma.financialYear.findFirst({ where: { companyId }, orderBy: { endDate: "desc" }, select: { name: true, endDate: true, periodFrequency: true } }),
  ]);
  return {
    steps: {
      company: Boolean(profile?.taxIdentificationNumber),
      books: activation?.status === "ACTIVATED",
      bank: Boolean(account),
      product: Boolean(item),
      customer: Boolean(customer),
      invoice: Boolean(invoice),
      bill: Boolean(bill),
    },
    // Nothing can be posted after this day until the next financial year exists.
    yearEnding: last && last.endDate < soon ? { name: last.name, endDate: last.endDate.toISOString().slice(0, 10), periodFrequency: last.periodFrequency } : null,
  };
}
