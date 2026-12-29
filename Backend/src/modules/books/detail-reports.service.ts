import { profitByDimension } from "./reports.service";
import type { AccountingCapability } from "@exceledge/accounting-domain";
import { money } from "../../lib/documents";
import { agedBalances } from "./ageing.service";
import { prisma } from "../../lib/prisma";
import { allProjectFigures } from "../workspace/projects.service";
import { customerProfitability, timeByCustomer } from "../workspace/time-billing.service";

type Range = { from?: Date; to?: Date };
/** A row may carry `open`: the document (KIND:id) or page it leads to. It is not a column. */
type Column = { key: string; label: string; kind?: "money" | "date" | "number" };
export type DetailReport = { columns: Column[]; rows: Array<Record<string, unknown>>; totals: string[]; notes: string[] };
type Definition = { needs: AccountingCapability; run: (companyId: string, range: Range) => Promise<DetailReport> };

/** Profit and loss with a column for each class, location or project. */
const profitBy = (kind: "costCentre" | "project" | "branchId", notes: string[]): Definition => ({
  needs: "report:view",
  run: async (companyId, range) => {
    const r = await profitByDimension(companyId, kind, range);
    const cells = (amounts: number[]) => ({ ...Object.fromEntries(r.columns.map((c, i) => [`c${i}`, round(amounts[i])])), total: round(amounts.reduce((s, n) => s + n, 0)) });
    const rows = r.sections.filter((s) => s.rows.length).flatMap((s) => [...s.rows.map((a) => ({ section: s.title, account: `${a.code} ${a.name}`, accountId: a.accountId, ...cells(a.amounts) })), { section: `Total ${s.title.toLowerCase()}`, account: "", ...cells(s.totals) }]);
    return {
      columns: [T("section", "Section"), T("account", "Account"), ...r.columns.map((c, i) => M(`c${i}`, c.name)), M("total", "Total")],
      rows: rows.length ? [...rows, { section: "Net profit", account: "", ...cells(r.profit) }] : [],
      totals: [],
      notes: [`From ${day(r.from)} to ${day(r.to)}. The total equals the profit and loss for the same dates.`, ...notes],
    };
  },
});

const LIMIT = 10_000;
/** A total over part of the rows would be wrong, so a report that does not fit is refused, never cut short. */
function whole<R>(rows: R[]) {
  if (rows.length > LIMIT) throw new Error(`This report has more than ${LIMIT.toLocaleString("en-US")} rows. Choose a shorter date range.`);
  return rows;
}
const during = (r: Range) => (r.from || r.to ? { ...(r.from ? { gte: r.from } : {}), ...(r.to ? { lte: r.to } : {}) } : undefined);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
const round = (n: number) => Math.round(n * 100) / 100;
const M = (key: string, label: string): Column => ({ key, label, kind: "money" });
const D = (key: string, label: string): Column => ({ key, label, kind: "date" });
const N = (key: string, label: string): Column => ({ key, label, kind: "number" });
const T = (key: string, label: string): Column => ({ key, label });

function group<R>(rows: R[], keyOf: (r: R) => string, start: (r: R) => Record<string, unknown>, add: (into: Record<string, unknown>, r: R) => void) {
  const out = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const key = keyOf(r);
    const into = out.get(key) ?? start(r);
    add(into, r);
    out.set(key, into);
  }
  return [...out.values()];
}
const words = (v: string) => { const w = v.toLowerCase().replace(/_/g, " "); return w[0].toUpperCase() + w.slice(1); };
const plus = (into: Record<string, unknown>, key: string, value: number) => (into[key] = round(Number(into[key] ?? 0) + value));

const SALES_NOTE = "Invoices before credit notes and refunds, in the company's currency. Sales without product lines, such as totals from the ERP, show as \"No product detail\".";

async function saleLines(companyId: string, range: Range) {
  const invoices = whole(await prisma.arInvoice.findMany({
    where: { companyId, status: "POSTED", invoiceDate: during(range), ...REAL_INVOICE },
    include: { lines: { orderBy: { lineNumber: "asc" } }, customer: { select: { name: true, customerType: true } } },
    orderBy: { invoiceDate: "desc" },
    take: LIMIT + 1,
  }));
  const ids = [...new Set(invoices.flatMap((i) => i.lines.map((l) => l.itemId)).filter((x): x is string => Boolean(x)))];
  const items = new Map((await prisma.inventoryItem.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, purchaseCost: true } })).map((i) => [i.id, i]));
  return invoices.flatMap((i) => {
    const rate = Number(i.exchangeRate);
    const head = { open: `INVOICE:${i.id}`, date: day(i.invoiceDate), invoice: i.invoiceNumber, customer: i.customer.name, customerType: i.customer.customerType };
    if (!i.lines.length) return [{ ...head, product: "No product detail", description: i.description ?? "", quantity: 0, net: round((money(i.net) - money(i.discount)) * rate), cost: null as number | null }];
    return i.lines.map((l) => {
      const item = l.itemId ? items.get(l.itemId) : undefined;
      const quantity = Number(l.quantity);
      return { ...head, product: item?.name ?? l.description, description: l.description, quantity, net: round(money(l.net) * rate), cost: item?.purchaseCost != null ? round(quantity * money(item.purchaseCost)) : null };
    });
  });
}

async function timeRows(companyId: string, range: Range, where: Record<string, unknown> = {}) {
  const rows = whole(await prisma.timeActivity.findMany({ where: { companyId, activityDate: during(range), ...where }, orderBy: { activityDate: "desc" }, take: LIMIT + 1 }));
  const invoiceIds = [...new Set(rows.map((t) => t.billedInvoiceId).filter(Boolean) as string[])];
  const invoices = new Map((invoiceIds.length ? await prisma.arInvoice.findMany({ where: { companyId, id: { in: invoiceIds } }, select: { id: true, invoiceNumber: true, invoiceDate: true } }) : []).map((i) => [i.id, i]));
  return rows.map((t) => ({
    ...(t.billedInvoiceId ? { open: `INVOICE:${t.billedInvoiceId}` } : {}),
    invoice: t.billedInvoiceId ? invoices.get(t.billedInvoiceId)?.invoiceNumber ?? "" : "",
    invoiceDate: t.billedInvoiceId ? day(invoices.get(t.billedInvoiceId)?.invoiceDate ?? null) : "",
    date: day(t.activityDate), person: t.personName, customer: t.customerName ?? "", service: t.service || "No service", hours: hours(t.durationMinutes), billable: t.billable ? "Yes" : "No",
    rate: t.hourlyRate == null ? null : money(t.hourlyRate), amount: t.billable && t.hourlyRate != null ? round(hours(t.durationMinutes) * money(t.hourlyRate)) : 0, notes: t.notes ?? "", edited: day(t.updatedAt),
  }));
}

async function openOrders(companyId: string, range: Range) {
  return prisma.commercialDocument.findMany({
    where: { companyId, kind: "PURCHASE_ORDER", status: { in: ["OPEN", "PARTIALLY_RECEIVED"] }, docDate: during(range) },
    include: { lines: { include: { item: { select: { name: true, type: true } } }, orderBy: { lineNumber: "asc" } } },
    orderBy: { docDate: "desc" },
    take: LIMIT + 1,
  });
}

const REAL_INVOICE = { OR: [{ sourceDocumentType: null }, { sourceDocumentType: { not: "CustomerOpening" } }] };
const CURRENCY_NOTE = "Amounts are in the company's currency, at the rate on each document. Voided documents are left out.";

type Paid = { gross: unknown; amountPaid: unknown; amountCredited: unknown; exchangeRate: unknown };
const amounts = (d: Paid) => {
  const rate = Number(d.exchangeRate);
  const [gross, paid, credited] = [money(d.gross as never), money(d.amountPaid as never), money(d.amountCredited as never)];
  return { gross: round(gross * rate), paid: round(paid * rate), credited: round(credited * rate), open: round((gross - paid - credited) * rate) };
};

async function invoiceRows(companyId: string, range: Range, by: "invoiceDate" | "dueDate" = "invoiceDate") {
  const rows = whole(await prisma.arInvoice.findMany({ where: { companyId, status: "POSTED", [by]: during(range) }, include: { customer: { select: { name: true } } }, orderBy: [{ [by]: "desc" }, { invoiceNumber: "desc" }], take: LIMIT + 1 }));
  return rows.map((i) => ({ open: `INVOICE:${i.id}`, date: day(i.invoiceDate), invoice: i.invoiceNumber, customer: i.customer.name, due: day(i.dueDate), ...rename(amounts(i)) }));
}
async function billRows(companyId: string, range: Range) {
  const rows = whole(await prisma.apBill.findMany({ where: { companyId, status: "POSTED", billDate: during(range) }, include: { supplier: { select: { name: true } } }, orderBy: [{ billDate: "desc" }, { billNumber: "desc" }], take: LIMIT + 1 }));
  return rows.map((b) => ({ open: `BILL:${b.id}`, date: day(b.billDate), number: b.billNumber, supplier: b.supplier.name, due: day(b.dueDate), ...rename(amounts(b)) }));
}
/** `open` is taken by the link, so what is still owed is `outstanding`. */
const rename = ({ open, ...a }: ReturnType<typeof amounts>) => ({ ...a, outstanding: open });
const INVOICE_COLUMNS = [D("date", "Date"), T("invoice", "Invoice"), T("customer", "Customer"), D("due", "Due date"), M("gross", "Amount"), M("paid", "Received"), M("credited", "Credited"), M("outstanding", "Open balance")];
const INVOICE_TOTALS = ["gross", "paid", "credited", "outstanding"];
const invoiceReport = (keep: (r: Awaited<ReturnType<typeof invoiceRows>>[number]) => boolean, by: "invoiceDate" | "dueDate" = "invoiceDate", note?: string): Definition => ({
  needs: "ar:view",
  run: async (companyId, range) => ({ columns: INVOICE_COLUMNS, rows: (await invoiceRows(companyId, range, by)).filter(keep), totals: INVOICE_TOTALS, notes: [...(note ? [note] : []), CURRENCY_NOTE] }),
});
const byCustomer = (columns: Column[], totals: string[], note: string): Definition => ({
  needs: "ar:view",
  run: async (companyId, range) => ({ columns, rows: await customerProfitability(companyId, range), totals, notes: [note] }),
});

const REPORTS: Record<string, Definition> = {
  "invoice-list": invoiceReport(() => true),
  "open-invoices": invoiceReport((r) => r.outstanding > 0.005, "invoiceDate", "What is still owed today. For an earlier date, use the ageing report."),
  "invoices-and-received-payments": invoiceReport((r) => r.paid > 0),
  "collections-report": invoiceReport((r) => r.outstanding > 0.005 && r.due < day(new Date()), "dueDate", "Invoices past their due date. The dates above are due dates."),
  "customer-balance-summary": {
    needs: "ar:view",
    run: async (companyId, range) => {
      const aged = await agedBalances(companyId, "receivables", range.to);
      const rows = group(aged.lines, (l) => l.partyId, (l) => ({ open: `/customers/${l.partyId}`, code: l.partyCode, customer: l.partyName }), (into, l) => plus(into, "balance", l.outstanding));
      return { columns: [T("code", "Code"), T("customer", "Customer"), M("balance", "Balance")], rows: rows.sort((a, b) => String(a.customer).localeCompare(String(b.customer))), totals: ["balance"], notes: [`At ${day(aged.asOf)}. The total equals the receivables account.`] };
    },
  },
  "customer-balance-detail": {
    needs: "ar:view",
    run: async (companyId, range) => {
      const aged = await agedBalances(companyId, "receivables", range.to);
      const rows = aged.lines.map((l) => ({ open: l.documentId ? `INVOICE:${l.documentId}` : `/customers/${l.partyId}`, customer: l.partyName, invoice: l.number, due: l.documentId ? day(l.dueDate) : "", outstanding: l.outstanding }));
      return { columns: [T("customer", "Customer"), T("invoice", "Invoice"), D("due", "Due date"), M("outstanding", "Open balance")], rows: rows.sort((a, b) => a.customer.localeCompare(b.customer) || a.due.localeCompare(b.due)), totals: ["outstanding"], notes: [`At ${day(aged.asOf)}. The total equals the receivables account.`] };
    },
  },
  "income-by-customer-summary": byCustomer([T("customer", "Customer"), M("income", "Income")], ["income"], "Posted invoices less credit notes, before tax, in the company's currency."),
  "profit-and-loss-by-customer": byCustomer([T("customer", "Customer"), M("income", "Income"), M("costs", "Costs"), M("profit", "Profit")], ["income", "costs", "profit"], "Income is posted invoices less credit notes, before tax. Costs are bill lines put on the customer."),
  "purchase-list": {
    needs: "ap:view",
    run: async (companyId, range) => ({ columns: [D("date", "Date"), T("number", "Bill"), T("supplier", "Supplier"), D("due", "Due date"), M("gross", "Amount"), M("paid", "Paid"), M("credited", "Credited"), M("outstanding", "Open balance")], rows: await billRows(companyId, range), totals: INVOICE_TOTALS, notes: [CURRENCY_NOTE] }),
  },
  "transaction-list-by-vendor": {
    needs: "ap:view",
    run: async (companyId, range) => ({ columns: [T("supplier", "Supplier"), D("date", "Date"), T("number", "Bill"), M("gross", "Amount"), M("paid", "Paid"), M("credited", "Credited"), M("outstanding", "Open balance")], rows: (await billRows(companyId, range)).sort((a, b) => a.supplier.localeCompare(b.supplier)), totals: INVOICE_TOTALS, notes: [CURRENCY_NOTE] }),
  },
  "expense-list": {
    needs: "expense:view",
    run: async (companyId, range) => {
      const rows = whole(await prisma.expense.findMany({ where: { companyId, expenseDate: during(range) }, include: { category: { select: { name: true } } }, orderBy: { expenseDate: "desc" }, take: LIMIT + 1 }));
      return { columns: [D("date", "Date"), T("number", "No."), T("payee", "Paid to"), T("category", "Category"), T("status", "Status"), M("net", "Before tax"), M("tax", "Tax"), M("gross", "Amount")], rows: rows.map((e) => ({ open: `EXPENSE:${e.id}`, date: day(e.expenseDate), number: e.number, payee: e.payeeName ?? e.employeeName ?? "", category: e.category.name, status: words(e.status), net: money(e.netAmount), tax: money(e.taxAmount), gross: money(e.grossAmount) })), totals: [], notes: ["Every status is listed, so amounts aren't added up. For totals, see the expenses report."] };
    },
  },
  "journal-entries": {
    needs: "journal:view",
    run: async (companyId, range) => {
      const rows = whole(await prisma.journal.findMany({ where: { companyId, journalDate: during(range) }, orderBy: [{ journalDate: "desc" }, { journalNumber: "desc" }], take: LIMIT + 1 }));
      return { columns: [D("date", "Date"), T("number", "Entry"), T("description", "Description"), T("document", "Document"), T("status", "Status"), T("currency", "Currency"), M("amount", "Amount")], rows: rows.map((j) => ({ open: `JOURNAL:${j.id}`, date: day(j.journalDate), number: j.journalNumber, description: j.description ?? "", document: j.sourceDocumentNumber ?? "", status: words(j.status), currency: j.currencyCode, amount: money(j.totalDebit) })), totals: [], notes: [] };
    },
  },
  "banking-transactions": {
    needs: "bank:view",
    run: async (companyId, range) => {
      const rows = whole(await prisma.bankTransaction.findMany({ where: { companyId, transactionDate: during(range) }, include: { financialAccount: { select: { name: true } } }, orderBy: { transactionDate: "desc" }, take: LIMIT + 1 }));
      return { columns: [D("date", "Date"), T("number", "No."), T("account", "Bank or cash account"), T("type", "Type"), T("party", "From or to"), T("description", "Description"), T("status", "Status"), M("amount", "Amount")], rows: rows.map((t) => ({ open: `BANK:${t.id}`, date: day(t.transactionDate), number: t.number, account: t.financialAccount.name, type: words(t.kind), party: t.partyName ?? "", description: t.description ?? "", status: words(t.status), amount: money(t.amount) })), totals: [], notes: [] };
    },
  },
  "estimates-by-customer": {
    needs: "ar:view",
    run: async (companyId, range) => {
      const rows = whole(await prisma.commercialDocument.findMany({ where: { companyId, kind: { in: ["ESTIMATE", "PROPOSAL"] }, docDate: during(range) }, orderBy: [{ partyName: "asc" }, { docDate: "desc" }], take: LIMIT + 1 }));
      return {
        columns: [T("customer", "Customer"), D("date", "Date"), T("number", "No."), T("status", "Status"), D("expires", "Expires"), T("currency", "Currency"), M("total", "Amount")],
        rows: rows.map((d) => ({ open: `${d.kind}:${d.id}`, customer: d.partyName, date: day(d.docDate), number: d.number, status: d.status, expires: day(d.expirationDate), currency: d.currency, total: money(d.total) })),
        totals: [], notes: [],
      };
    },
  },
  "open-purchase-order-list": {
    needs: "ap:view",
    run: async (companyId, range) => ({
      columns: [D("date", "Date"), T("number", "No."), T("supplier", "Supplier"), D("due", "Expected"), T("status", "Status"), T("currency", "Currency"), M("total", "Amount")],
      rows: (await openOrders(companyId, range)).map((d) => ({ open: `PURCHASE_ORDER:${d.id}`, date: day(d.docDate), number: d.number, supplier: d.partyName, due: day(d.dueDate), status: d.status, currency: d.currency, total: money(d.total) })),
      totals: [], notes: [],
    }),
  },
  "open-purchase-order-detail": {
    needs: "ap:view",
    run: async (companyId, range) => ({
      columns: [D("date", "Date"), T("number", "No."), T("supplier", "Supplier"), T("product", "Product or category"), N("ordered", "Ordered"), N("received", "Received"), N("left", "Still to come"), T("currency", "Currency"), M("value", "Open value")],
      rows: (await openOrders(companyId, range)).flatMap((d) =>
        d.lines.map((l) => {
          const ordered = Number(l.quantity);
          // Only stock is received; anything else is open until billed.
          const done = l.item?.type === "INVENTORY" ? Number(l.receivedQuantity) : Number(l.billedQuantity);
          const left = Math.max(0, ordered - done);
          return { open: `PURCHASE_ORDER:${d.id}`, date: day(d.docDate), number: d.number, supplier: d.partyName, product: l.item?.name ?? l.description, ordered, received: done, left, currency: d.currency, value: ordered ? round((money(l.net) * left) / ordered) : 0 };
        }),
      ).filter((r) => r.left > 0),
      totals: [], notes: ["Lines that aren't stock count as received when they are billed."],
    }),
  },
  "sales-by-product-service-detail": {
    needs: "ar:view",
    run: async (companyId, range) => ({
      columns: [T("product", "Product or service"), D("date", "Date"), T("invoice", "Invoice"), T("customer", "Customer"), T("description", "Description"), N("quantity", "Qty"), M("net", "Amount")],
      rows: (await saleLines(companyId, range)).sort((a, b) => a.product.localeCompare(b.product) || b.date.localeCompare(a.date)),
      totals: ["net"], notes: [SALES_NOTE],
    }),
  },
  "sales-by-product-service-summary": {
    needs: "ar:view",
    run: async (companyId, range) => {
      const rows = group(await saleLines(companyId, range), (l) => l.product, (l) => ({ product: l.product }), (into, l) => (plus(into, "quantity", l.quantity), plus(into, "net", l.net)));
      const total = rows.reduce((s, r) => s + Number(r.net), 0);
      return {
        columns: [T("product", "Product or service"), N("quantity", "Qty"), M("net", "Amount"), N("share", "% of sales")],
        rows: rows.map((r) => ({ ...r, share: total ? round((Number(r.net) / total) * 100) : 0 })).sort((a, b) => Number((b as { net?: unknown }).net) - Number((a as { net?: unknown }).net)),
        totals: ["net"], notes: [SALES_NOTE],
      };
    },
  },
  "sales-by-customer-type-detail": {
    needs: "ar:view",
    run: async (companyId, range) => ({
      columns: [T("customerType", "Customer type"), T("customer", "Customer"), D("date", "Date"), T("invoice", "Invoice"), T("product", "Product or service"), M("net", "Amount")],
      rows: (await saleLines(companyId, range)).sort((a, b) => a.customerType.localeCompare(b.customerType) || a.customer.localeCompare(b.customer)),
      totals: ["net"], notes: [SALES_NOTE],
    }),
  },
  "product-item-profitability-by-customer": {
    needs: "ar:view",
    run: async (companyId, range) => {
      const lines = await saleLines(companyId, range);
      const rows = group(lines, (l) => `${l.customer}\n${l.product}`, (l) => ({ customer: l.customer, product: l.product, known: true }), (into, l) => {
        plus(into, "quantity", l.quantity);
        plus(into, "net", l.net);
        if (l.cost === null) into.known = false;
        else plus(into, "cost", l.cost);
      });
      return {
        columns: [T("customer", "Customer"), T("product", "Product or service"), N("quantity", "Qty"), M("net", "Sales"), M("cost", "Estimated cost"), M("margin", "Estimated margin")],
        rows: rows.map(({ known, ...r }) => ({ ...r, cost: known ? r.cost : "", margin: known ? round(Number(r.net) - Number(r.cost)) : "" })).sort((a, b) => String((a as { customer?: string }).customer).localeCompare(String((b as { customer?: string }).customer))),
        totals: ["net"],
        notes: [SALES_NOTE, "Estimated cost is quantity times the item's current purchase cost, not cost of sales from the ledger. Blank when no purchase cost is set."],
      };
    },
  },
  "project-profitability-summary": {
    needs: "project:view",
    run: async (companyId) => {
      const projects = await prisma.project.findMany({ where: { companyId }, select: { id: true, name: true, code: true, status: true }, orderBy: { name: "asc" } });
      const figures = new Map((await allProjectFigures(companyId)).map((f) => [f.projectId, f]));
      const rows = projects.map((p) => {
        const { income, costs, profit } = figures.get(p.id)!;
        return { open: `/projects/${p.id}`, project: p.name, status: String(p.status), income, costs, profit, margin: income ? round((profit / income) * 100) : "" };
      });
      return { columns: [T("project", "Project"), T("status", "Status"), M("income", "Income"), M("costs", "Costs"), M("profit", "Profit"), N("margin", "Margin %")], rows, totals: ["income", "costs", "profit"], notes: ["All posted entries tagged to the project, whatever the dates."] };
    },
  },
  "profit-and-loss-by-class": profitBy("costCentre", ["Lines without a class are under Not specified."]),
  "profit-and-loss-by-location": profitBy("branchId", ["Location is the branch on the document, including branches sent by Excel Edge."]),
  "profit-and-loss-by-project": profitBy("project", ["Labour cost isn't included: it is a management figure on each project, not a posting."]),
  "time-activities-by-employee-detail": {
    needs: "team:view",
    run: async (companyId, range) => ({
      columns: [T("person", "Employee"), D("date", "Date"), T("customer", "Customer"), T("service", "Service"), N("hours", "Hours"), T("billable", "Billable"), M("rate", "Rate"), M("amount", "Amount"), T("notes", "Notes")],
      rows: (await timeRows(companyId, range)).sort((a, b) => a.person.localeCompare(b.person) || b.date.localeCompare(a.date)),
      totals: ["hours", "amount"], notes: [],
    }),
  },
  "recent-edited-time-activities": {
    needs: "team:view",
    run: async (companyId, range) => ({
      columns: [D("edited", "Last changed"), T("person", "Employee"), D("date", "Date"), T("customer", "Customer"), T("service", "Service"), N("hours", "Hours"), T("billable", "Billable")],
      rows: (await timeRows(companyId, range)).sort((a, b) => b.edited.localeCompare(a.edited)),
      totals: ["hours"], notes: [],
    }),
  },
  "time-summary-by-pay-type": {
    needs: "team:view",
    run: async (companyId, range) => ({
      columns: [T("service", "Service"), T("billable", "Billable"), N("entries", "Entries"), N("hours", "Hours"), M("amount", "Billable amount")],
      rows: group(await timeRows(companyId, range), (t) => `${t.service}\n${t.billable}`, (t) => ({ service: t.service, billable: t.billable }), (into, t) => (plus(into, "entries", 1), plus(into, "hours", t.hours), plus(into, "amount", t.amount))),
      totals: ["hours", "amount"], notes: ["Time here is recorded by service, not by pay type, so it is summed by service."],
    }),
  },
  "unbilled-time": {
    needs: "team:view",
    run: async (companyId, range) => ({
      columns: [T("customer", "Customer"), D("date", "Date"), T("person", "Employee"), T("service", "Service"), N("hours", "Hours"), M("rate", "Rate"), M("amount", "Amount")],
      rows: (await timeRows(companyId, range, { billable: true, billedInvoiceId: null })).sort((a, b) => a.customer.localeCompare(b.customer)),
      totals: ["hours", "amount"], notes: ["Billable time no posted invoice has charged yet. Time comes back here when its invoice is voided or the line is taken off."],
    }),
  },
  "billed-time": {
    needs: "team:view",
    run: async (companyId, range) => ({
      columns: [T("customer", "Customer"), D("date", "Date"), T("person", "Employee"), T("service", "Service"), N("hours", "Hours"), M("rate", "Rate"), M("amount", "Amount"), T("invoice", "Invoice"), D("invoiceDate", "Invoice date")],
      rows: (await timeRows(companyId, range, { billedInvoiceId: { not: null } })).sort((a, b) => a.customer.localeCompare(b.customer) || b.date.localeCompare(a.date)),
      totals: ["hours", "amount"], notes: ["Time charged on a posted invoice, by the date the work was done. Amounts are the time's rate; the invoice line may have been changed."],
    }),
  },
  "time-by-customer": {
    needs: "team:view",
    run: async (companyId, range) => ({
      columns: [T("customer", "Customer"), N("hours", "Hours"), N("billableHours", "Billable hours"), N("nonBillableHours", "Not billable hours"), M("billed", "Billed"), M("unbilled", "Unbilled")],
      rows: await timeByCustomer(companyId, range),
      totals: ["hours", "billableHours", "nonBillableHours", "billed", "unbilled"], notes: [],
    }),
  },
  "customer-profitability": {
    needs: "report:view",
    run: async (companyId, range) => ({
      columns: [T("customer", "Customer"), M("income", "Income"), M("costs", "Costs"), M("profit", "Profit"), N("margin", "Margin %")],
      rows: await customerProfitability(companyId, range),
      totals: ["income", "costs", "profit"],
      notes: ["Income is posted invoices less credit notes, before tax, in the company's currency. Costs are bill lines put on the customer. Labour cost isn't included; it shows on each project."],
    }),
  },
  "unbilled-charges": {
    needs: "ar:view",
    run: async (companyId, range) => {
      const rows = whole(await prisma.commercialDocument.findMany({ where: { companyId, kind: "DELAYED_CHARGE", status: "OPEN", docDate: during(range) }, orderBy: [{ partyName: "asc" }, { docDate: "asc" }], take: LIMIT + 1 }));
      return { columns: [T("customer", "Customer"), D("date", "Date"), T("number", "No."), T("memo", "Memo"), T("currency", "Currency"), M("total", "Amount")], rows: rows.map((d) => ({ open: `${d.kind}:${d.id}`, customer: d.partyName, date: day(d.docDate), number: d.number, memo: d.memo ?? "", currency: d.currency, total: money(d.total) })), totals: [], notes: [] };
    },
  },
  "statement-list": {
    needs: "ar:view",
    run: async (companyId, range) => {
      const events = whole(await prisma.auditEvent.findMany({ where: { companyId, action: "EMAIL", entityType: "Customer", createdAt: during(range) }, orderBy: { createdAt: "desc" }, take: LIMIT + 1 }));
      const sent = events.filter((e) => (e.afterJson as { kind?: string } | null)?.kind === "STATEMENT");
      const names = new Map((await prisma.customer.findMany({ where: { companyId, id: { in: sent.map((e) => e.entityId ?? "") } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      return { columns: [D("date", "Sent"), T("customer", "Customer"), T("to", "To")], rows: sent.map((e) => ({ open: `/customers/${e.entityId}`, date: day(e.createdAt), customer: names.get(e.entityId ?? "") ?? "", to: (e.afterJson as { to?: string }).to ?? "" })), totals: [], notes: ["Statements emailed from this app."] };
    },
  },
};

export const detailReport = (slug: string) => (Object.prototype.hasOwnProperty.call(REPORTS, slug) ? REPORTS[slug] : undefined);

export const detailReportSlugs = () => Object.keys(REPORTS);
