/**
 * What each import accepts and how it is recorded. Every type goes through the service its own form uses, so tax,
 * stock, approvals, closed periods and journals follow the same rules as typing it in.
 */
import type { AccountingCapability } from "@exceledge/accounting-domain";
import { randomUUID } from "node:crypto";
import type { Actor } from "../../lib/http";
import { prisma } from "../../lib/prisma";
import * as ap from "../ap/ap.service";
import * as ar from "../ar/ar.service";
import * as banking from "../banking/banking.service";
import { createDimension } from "../books/books.service";
import { createDocument, documentBody } from "../commercial/commercial.service";
import { adjustmentBody, createAdjustment } from "../inventory/stock-documents.service";
import { createBranch } from "../setup/branch.service";
import { createTime, employeeBody, saveEmployee, timeBody } from "../workspace/team.service";
import type { Lookups } from "./lookups";

export type Column = { key: string; label: string; required?: boolean; kind?: "number" | "date" | "yesno"; aliases: string[]; example?: string };
export type Row = Record<string, string | number | boolean | undefined>;
type Made = { id: string; number?: string | null };
type Context = { companyId: string; find: Lookups; actor: Actor };
export type ImportType = {
  title: string;
  /** One word for one record, used in messages. */
  noun: string;
  plural: string;
  /** All of these are needed. */
  needs: AccountingCapability[];
  hint: string;
  listPath: string;
  columns: Column[];
  /** Rows with the same number are one document. */
  grouped?: boolean;
  create: (ctx: Context, rows: Row[]) => Promise<Made>;
};

const C = (key: string, label: string, aliases: string[], over: Partial<Column> = {}): Column => ({ key, label, aliases: [label.toLowerCase(), ...aliases], ...over });
const NUMBER = C("number", "Number", ["num", "no", "no.", "doc number", "document number", "ref no.", "ref no", "reference", "transaction id"], { required: true, example: "1001" });
const DATE = C("date", "Date", ["transaction date", "txn date", "invoice date"], { required: true, kind: "date", example: "2026-01-15" });
const MEMO = C("memo", "Memo", ["memo/description", "note", "notes", "message"], { example: "From QuickBooks" });
const CUSTOMER = C("customer", "Customer", ["name", "customer name", "customer full name", "client"], { required: true, example: "Kigali Shop" });
const SUPPLIER = C("supplier", "Supplier", ["name", "vendor", "vendor name", "supplier name", "payee"], { required: true, example: "Musanze Mill" });
const LOCATION = C("location", "Location", ["branch", "department"]);
const AMOUNT = C("amount", "Amount", ["total", "line amount", "amount line", "total amount"], { required: true, kind: "number", example: "50000" });
const LINES = [
  C("item", "Product or service", ["item", "product/service", "product", "service", "sku"]),
  C("description", "Description", ["line description", "item description"], { example: "Consulting" }),
  C("quantity", "Quantity", ["qty"], { kind: "number", example: "1" }),
  C("unitPrice", "Rate", ["price", "unit price", "sales price", "cost", "unit cost"], { kind: "number", example: "50000" }),
  C("amount", "Amount", ["line amount", "total", "amount line"], { kind: "number", example: "50000" }),
  C("tax", "Tax code", ["tax", "vat", "vat code", "tax rate"]),
  C("taxInclusive", "Amount includes tax", ["tax inclusive", "includes tax"], { kind: "yesno" }),
  C("class", "Class", []),
  C("project", "Project", ["customer project", "job"]),
];
const ACCOUNT = C("account", "Account", ["category", "expense account", "account name", "distribution account"]);
const BANK = (label: string, aliases: string[]) => C("bank", label, ["bank account", "bank", ...aliases], { required: true, example: "Bank of Kigali" });
const METHOD = C("method", "Payment method", ["method", "payment type"], { example: "Bank transfer" });

const str = (v: Row[string]) => (v === undefined ? "" : String(v).trim());
const num = (v: Row[string]) => (typeof v === "number" ? v : undefined);
const round = (n: number) => Math.round(n * 100) / 100;
/** One value for the whole document, taken from whichever of its rows has it; two different values can't both be right. */
function shared(rows: Row[], key: string, label = key) {
  const values = [...new Map(rows.map((r) => str(r[key])).filter(Boolean).map((v) => [v.toLowerCase(), v])).values()];
  if (values.length > 1) throw new Error(`Rows with this number have different ${label} values: ${values.slice(0, 2).join(" and ")}`);
  return values[0] ?? "";
}
const positive = (r: Row) => {
  const amount = num(r.amount);
  if (!amount || amount <= 0) throw new Error("The amount must be above zero");
  return round(amount);
};
const PURCHASE_METHODS = { cash: "CASH", mobile: "MOBILE_MONEY", momo: "MOBILE_MONEY", airtel: "MOBILE_MONEY", cheque: "CHEQUE", check: "CHEQUE", eft: "EFT", bank: "BANK", transfer: "BANK", online: "BANK", card: "BANK" };
/** The old system's number stays findable on documents that take a number of their own here. */
const note = (rows: Row[]) => [`Imported ${shared(rows, "number", "number")}`, str(rows[0].memo)].filter(Boolean).join(". ");

function method(rows: Row[], allowed: Record<string, string>, fallback: string) {
  const raw = shared(rows, "method", "payment method").toLowerCase();
  if (!raw) return fallback;
  for (const [word, value] of Object.entries(allowed)) if (raw.includes(word)) return value;
  throw new Error(`Payment method ${raw} isn't known; use cash, bank transfer, mobile money, card or cheque`);
}
const SALES_METHODS = { cash: "CASH", mobile: "MOBILE_MONEY", momo: "MOBILE_MONEY", airtel: "MOBILE_MONEY", card: "CARD", visa: "CARD", cheque: "CHEQUE", check: "CHEQUE", online: "ONLINE", bank: "BANK", transfer: "BANK", eft: "BANK", deposit: "BANK" };

async function tags({ find }: Context, r: Row) {
  return { costCentre: str(r.class) ? (await find.class(str(r.class))).code : undefined, project: str(r.project) ? (await find.project(str(r.project))).code : undefined };
}
async function documentLines(ctx: Context, rows: Row[], withAccount: boolean) {
  const out = [];
  for (const r of rows) {
    const [quantity, rate, amount] = [num(r.quantity) ?? 1, num(r.unitPrice), num(r.amount)];
    if (quantity <= 0) throw new Error("The quantity must be above zero");
    if (rate === undefined && amount === undefined) throw new Error("Each line needs an amount, or a quantity and a rate");
    if ((rate ?? 0) < 0 || (amount ?? 0) < 0) throw new Error("Amounts can't be negative; import a discount or return as a credit");
    if (rate !== undefined && amount !== undefined && Math.abs(quantity * rate - amount) > 0.01) throw new Error(`${quantity} × ${rate} is ${round(quantity * rate)}, not ${amount}`);
    const itemId = str(r.item) ? (await ctx.find.item(str(r.item))).id : undefined;
    const accountId = withAccount && str(r.account) ? (await ctx.find.account(str(r.account))).id : undefined;
    // A total that doesn't divide evenly is kept exact, as one unit; stock always needs its real quantity.
    const exact = rate ?? amount! / quantity;
    const even = Math.abs(round(exact) * quantity - (amount ?? round(exact) * quantity)) < 0.005;
    if (!even && itemId) throw new Error(`${amount} doesn't divide evenly by ${quantity}; add the rate`);
    out.push({
      description: str(r.description) || str(r.item) || str(r.account) || str(r.memo) || "Imported",
      quantity: rate !== undefined || even ? quantity : 1,
      unitPrice: rate ?? (even ? round(exact) : amount!),
      itemId,
      accountId,
      taxCode: str(r.tax) ? (await ctx.find.tax(str(r.tax))).code : undefined,
      taxInclusive: r.taxInclusive === true || undefined,
      ...(await tags(ctx, r)),
    });
  }
  return out;
}
const location = async (ctx: Context, rows: Row[]) => {
  const name = shared(rows, "location", "location");
  return name ? (await ctx.find.location(name)).id : undefined;
};
const date = (rows: Row[]) => shared(rows, "date", "date");

/** Money out or in, split over accounts. */
const bankColumns = (party: string, bank: Column) => [NUMBER, DATE, bank, C("party", party, ["name", "payee", "received from", "vendor", "customer"], { example: "Rwanda Energy" }), { ...ACCOUNT, required: true, example: "Utilities" }, AMOUNT, C("description", "Description", ["line description"]), MEMO, C("class", "Class", []), C("project", "Project", ["job"]), LOCATION];
const bankMoney = (post: "makePayment" | "receiveMoney", how: string) => async (ctx: Context, rows: Row[]) => {
  const lines = [];
  for (const r of rows) lines.push({ accountId: (await ctx.find.account(str(r.account))).id, amount: positive(r), description: str(r.description) || undefined, ...(await tags(ctx, r)) });
  const number = shared(rows, "number", "number");
  return banking[post](ctx.companyId, {
    financialAccountId: (await ctx.find.bank(shared(rows, "bank", "bank account"))).id,
    transactionDate: date(rows),
    lines,
    method: how as never,
    reference: number,
    ...(how === "CHEQUE" ? { chequeNumber: number } : {}),
    partyName: shared(rows, "party", "name") || undefined,
    description: str(rows[0].memo) || undefined,
    branchId: await location(ctx, rows),
  }, ctx.actor) as Promise<Made>;
};
const NO_VAT = "The whole amount goes to the account given: VAT isn't split out. Where VAT can be claimed back, import a bill instead.";

const party = (rows: Row[], key: "customer" | "supplier") => {
  const name = shared(rows, key, key);
  if (!name) throw new Error(`The ${key} is required`);
  return name;
};

/** Payments name the invoices or bills they settle; what is left over stays on the account. */
async function settled(rows: Row[], key: string, open: (number: string) => Promise<{ id: string } | null>) {
  const out = new Map<string, number>();
  for (const r of rows) {
    const number = str(r[key]);
    if (!number) continue;
    const doc = await open(number);
    if (!doc) throw new Error(`${number} isn't recorded for this ${key === "invoice" ? "customer" : "supplier"}`);
    out.set(doc.id, round((out.get(doc.id) ?? 0) + positive(r)));
  }
  return [...out].map(([id, amount]) => ({ id, amount }));
}

const hours = (v: string) => {
  const clock = v.match(/^(\d{1,2}):([0-5]\d)(:\d\d)?$/);
  const minutes = clock ? Number(clock[1]) * 60 + Number(clock[2]) : Math.round(Number(v.replace(",", ".")) * 60);
  if (!Number.isFinite(minutes) || minutes <= 0) throw new Error("Hours must look like 1.5 or 1:30");
  return minutes;
};

const commercial = (slug: "estimate" | "purchase-order") => async (ctx: Context, rows: Row[]) => {
  const sales = slug === "estimate";
  const doc = await createDocument(ctx.companyId, slug, documentBody.parse({
    number: shared(rows, "number", "number"),
    ...(sales ? { customerId: (await ctx.find.customer(party(rows, "customer"))).id } : { supplierId: (await ctx.find.supplier(party(rows, "supplier"))).id }),
    docDate: date(rows),
    [sales ? "expirationDate" : "dueDate"]: shared(rows, "until", sales ? "expiry date" : "expected date") || undefined,
    memo: str(rows[0].memo) || undefined,
    branchId: await location(ctx, rows),
    lines: await documentLines(ctx, rows, !sales),
  }), ctx.actor);
  return { id: doc.id, number: doc.number };
};

export const IMPORT_TYPES: Record<string, ImportType> = {
  "sales-receipts": {
    title: "Sales receipts", noun: "sales receipt", plural: "sales receipts", needs: ["ar:manage"], listPath: "/sales/receipts", grouped: true,
    hint: "Sales paid at once. Rows with the same number become one receipt with several lines.",
    columns: [NUMBER, DATE, CUSTOMER, BANK("Deposited to", ["deposit to", "paid into"]), METHOD, ...LINES, MEMO, LOCATION],
    create: async (ctx, rows) => {
      const { invoice } = await ar.createSalesReceipt(ctx.companyId, { customerId: (await ctx.find.customer(party(rows, "customer"))).id, date: date(rows), lines: await documentLines(ctx, rows, false), method: method(rows, SALES_METHODS, "BANK") as never, financialAccountId: (await ctx.find.bank(shared(rows, "bank", "bank account"))).id, reference: shared(rows, "number", "number"), description: note(rows), branchId: await location(ctx, rows) }, ctx.actor);
      return { id: invoice.id, number: invoice.invoiceNumber };
    },
  },
  "credit-notes": {
    title: "Credit notes", noun: "credit note", plural: "credit notes", needs: ["ar:manage"], listPath: "/sales/credits", grouped: true,
    hint: "Credits that reduce sales and VAT. For a credit that was still open in the old system, use Open invoices with a negative balance.",
    columns: [NUMBER, DATE, CUSTOMER, C("reason", "Reason", []), ...LINES, MEMO, LOCATION],
    create: async (ctx, rows) => {
      const doc = await ar.createCreditNote(ctx.companyId, { customerId: (await ctx.find.customer(party(rows, "customer"))).id, noteDate: date(rows), reason: shared(rows, "reason", "reason") || "Imported credit note", description: note(rows), lines: await documentLines(ctx, rows, false), returnItems: false, branchId: await location(ctx, rows) }, ctx.actor);
      return { id: doc.id, number: doc.creditNoteNumber };
    },
  },
  "refund-receipts": {
    title: "Refund receipts", noun: "refund", plural: "refunds", needs: ["ar:manage", "bank:manage"], listPath: "/sales/credits", grouped: true,
    hint: "Money paid back to customers. Each also records the credit note for what was refunded.",
    columns: [NUMBER, DATE, CUSTOMER, BANK("Paid from", ["refund from"]), C("reason", "Reason", []), ...LINES, MEMO, LOCATION],
    create: async (ctx, rows) => {
      const doc = await ar.createRefund(ctx.companyId, { customerId: (await ctx.find.customer(party(rows, "customer"))).id, refundDate: date(rows), financialAccountId: (await ctx.find.bank(shared(rows, "bank", "bank account"))).id, reason: shared(rows, "reason", "reason") || "Imported refund", reference: shared(rows, "number", "number"), description: note(rows), lines: await documentLines(ctx, rows, false), returnItems: false, branchId: await location(ctx, rows) }, ctx.actor);
      return { id: doc.id, number: doc.refundNumber };
    },
  },
  "receive-payments": {
    title: "Payments received", noun: "payment", plural: "payments", needs: ["ar:manage"], listPath: "/sales/payments", grouped: true,
    hint: "Give the invoice each amount pays. Without one, the money stays as credit on the customer's account.",
    columns: [NUMBER, DATE, CUSTOMER, AMOUNT, C("invoice", "Invoice number", ["invoice", "invoice no", "applied to"], { example: "INV-2026-000001" }), BANK("Deposited to", ["deposit to", "paid into"]), METHOD, MEMO],
    create: async (ctx, rows) => {
      const customerId = (await ctx.find.customer(party(rows, "customer"))).id;
      const allocations = await settled(rows, "invoice", (n) => prisma.arInvoice.findFirst({ where: { companyId: ctx.companyId, customerId, status: "POSTED", OR: [{ invoiceNumber: n }, { sourceDocumentNumber: n }] }, select: { id: true } }));
      const doc = await ar.createReceipt(ctx.companyId, { customerId, receiptDate: date(rows), amount: round(rows.reduce((s, r) => s + positive(r), 0)), method: method(rows, SALES_METHODS, "BANK") as never, financialAccountId: (await ctx.find.bank(shared(rows, "bank", "bank account"))).id, reference: shared(rows, "number", "number"), description: str(rows[0].memo) || undefined, allocations: allocations.map((a) => ({ invoiceId: a.id, amount: a.amount })) }, ctx.actor);
      return { id: doc.id, number: doc.receiptNumber };
    },
  },
  "bill-payments": {
    title: "Bill payments", noun: "bill payment", plural: "bill payments", needs: ["ap:manage"], listPath: "/supplier-payments", grouped: true,
    hint: "Give the bill each amount pays, by its number here or the supplier's. Without one, the money stays as credit with the supplier.",
    columns: [NUMBER, DATE, SUPPLIER, AMOUNT, C("bill", "Bill number", ["bill", "bill no", "applied to"], { example: "B-204" }), BANK("Paid from", ["bank/credit account"]), METHOD, MEMO],
    create: async (ctx, rows) => {
      const supplierId = (await ctx.find.supplier(party(rows, "supplier"))).id;
      const allocations = await settled(rows, "bill", (n) => prisma.apBill.findFirst({ where: { companyId: ctx.companyId, supplierId, status: "POSTED", OR: [{ billNumber: n }, { supplierInvoiceNumber: n }] }, select: { id: true } }));
      const amount = round(rows.reduce((s, r) => s + positive(r), 0));
      const doc = await ap.createPayment(ctx.companyId, { supplierId, paymentDate: date(rows), amount, method: method(rows, PURCHASE_METHODS, "BANK") as never, financialAccountId: (await ctx.find.bank(shared(rows, "bank", "bank account"))).id, reference: shared(rows, "number", "number"), description: str(rows[0].memo) || undefined, allowUnallocated: true, allocations: allocations.map((a) => ({ billId: a.id, amount: a.amount })) }, ctx.actor);
      return { id: doc.id, number: doc.paymentNumber };
    },
  },
  "supplier-credits": {
    title: "Supplier credits", noun: "supplier credit", plural: "supplier credits", needs: ["ap:manage"], listPath: "/purchases/credits", grouped: true,
    hint: "Credits from suppliers. For a credit that was still open in the old system, use Open bills with a negative balance.",
    columns: [NUMBER, DATE, SUPPLIER, C("reason", "Reason", []), ACCOUNT, ...LINES, MEMO, LOCATION],
    create: async (ctx, rows) => {
      const doc = await ap.createCreditNote(ctx.companyId, { supplierId: (await ctx.find.supplier(party(rows, "supplier"))).id, noteDate: date(rows), supplierReference: shared(rows, "number", "number"), reason: shared(rows, "reason", "reason") || "Imported supplier credit", description: str(rows[0].memo) || undefined, lines: await documentLines(ctx, rows, true), branchId: await location(ctx, rows) }, ctx.actor);
      return { id: doc.id, number: doc.creditNoteNumber };
    },
  },
  estimates: {
    title: "Estimates", noun: "estimate", plural: "estimates", needs: ["ar:manage"], listPath: "/sales/estimates", grouped: true,
    hint: "Estimates post nothing to the books. Each keeps its number.",
    columns: [NUMBER, DATE, C("until", "Expiry date", ["expiration date", "expires", "valid until"], { kind: "date" }), CUSTOMER, ...LINES, MEMO, LOCATION],
    create: commercial("estimate"),
  },
  "purchase-orders": {
    title: "Purchase orders", noun: "purchase order", plural: "purchase orders", needs: ["ap:manage"], listPath: "/purchases/orders", grouped: true,
    hint: "Orders post nothing to the books. Each keeps its number. If orders need approval here, they wait for it.",
    columns: [NUMBER, DATE, C("until", "Expected date", ["due date", "ship date"], { kind: "date" }), SUPPLIER, ACCOUNT, ...LINES, MEMO, LOCATION],
    create: commercial("purchase-order"),
  },
  cheques: { title: "Cheques", noun: "cheque", plural: "cheques", needs: ["bank:manage"], listPath: "/banking/transactions", grouped: true, hint: NO_VAT, columns: bankColumns("Payee", BANK("Bank account", ["paid from"])), create: bankMoney("makePayment", "CHEQUE") },
  "credit-card-charges": { title: "Credit card charges", noun: "card charge", plural: "card charges", needs: ["bank:manage"], listPath: "/banking/transactions", grouped: true, hint: NO_VAT, columns: bankColumns("Payee", BANK("Credit card account", ["credit card", "card"])), create: bankMoney("makePayment", "CARD") },
  "credit-card-credits": { title: "Credit card credits", noun: "card credit", plural: "card credits", needs: ["bank:manage"], listPath: "/banking/transactions", grouped: true, hint: "Money returned to a company credit card. " + NO_VAT, columns: bankColumns("Payee", BANK("Credit card account", ["credit card", "card"])), create: bankMoney("receiveMoney", "CARD") },
  "cash-purchases": { title: "Cash purchases", noun: "cash purchase", plural: "cash purchases", needs: ["bank:manage"], listPath: "/banking/transactions", grouped: true, hint: NO_VAT, columns: bankColumns("Payee", BANK("Cash account", ["petty cash", "paid from"])), create: bankMoney("makePayment", "CASH") },
  deposits: { title: "Deposits", noun: "deposit", plural: "deposits", needs: ["bank:manage"], listPath: "/banking/deposits", grouped: true, hint: "Money put in the bank, by the account it came from. Customer payments belong under Payments received.", columns: bankColumns("Received from", BANK("Deposited to", ["deposit to"])), create: bankMoney("receiveMoney", "BANK_TRANSFER") },
  transfers: {
    title: "Transfers", noun: "transfer", plural: "transfers", needs: ["bank:manage"], listPath: "/banking/transactions",
    hint: "Money moved between your own bank and cash accounts.",
    columns: [NUMBER, DATE, C("from", "From account", ["transfer from", "from"], { required: true, example: "Bank of Kigali" }), C("to", "To account", ["transfer to", "to"], { required: true, example: "Petty cash" }), AMOUNT, MEMO],
    create: async (ctx, [r]) => (await banking.transferFunds(ctx.companyId, { fromAccountId: (await ctx.find.bank(str(r.from))).id, toAccountId: (await ctx.find.bank(str(r.to))).id, transactionDate: str(r.date), amount: positive(r), reference: str(r.number), description: str(r.memo) || undefined }, ctx.actor)) as Made,
  },
  "stock-adjustment": {
    title: "Stock adjustments", noun: "stock adjustment", plural: "stock adjustments", needs: ["inventory:manage"], listPath: "/inventory/adjustments", grouped: true,
    hint: "The change is what to add (5) or take away (-5), not the new quantity.",
    columns: [NUMBER, DATE, C("reason", "Reason", ["adjustment reason"], { required: true, example: "Damaged" }), { ...ACCOUNT, required: true, aliases: [...ACCOUNT.aliases, "adjustment account"], example: "Stock adjustments" }, C("item", "Product", ["item", "product/service", "sku"], { required: true, example: "Cement 50kg" }), C("change", "Change in quantity", ["change", "qty change", "quantity change", "change in qty"], { required: true, kind: "number", example: "-5" }), C("unitCost", "Unit cost", ["cost"], { kind: "number" }), MEMO],
    create: async (ctx, rows) => {
      const lines = [];
      for (const r of rows) lines.push({ itemId: (await ctx.find.item(str(r.item))).id, change: num(r.change) ?? 0, unitCost: num(r.unitCost) });
      const doc = await createAdjustment(ctx.companyId, adjustmentBody.parse({ number: shared(rows, "number", "number"), type: "QUANTITY", date: date(rows), reason: shared(rows, "reason", "reason"), accountId: (await ctx.find.account(shared(rows, "account", "account"))).id, memo: str(rows[0].memo) || undefined, lines }), ctx.actor);
      return doc as unknown as Made;
    },
  },
  "time-activities": {
    title: "Time activities", noun: "time entry", plural: "time entries", needs: ["team:manage"], listPath: "/time",
    hint: "Hours can be 1.5 or 1:30. The person can be an employee, a contractor from the supplier list, or just a name.",
    columns: [DATE, C("person", "Employee", ["name", "worker", "staff"], { required: true, example: "Aline Uwase" }), C("hours", "Hours", ["duration", "time"], { required: true, example: "1.5" }), { ...CUSTOMER, required: false, aliases: ["customer", "client", "customer name"] }, C("project", "Project", ["job"]), C("item", "Service", ["product/service", "item"]), C("billable", "Billable", [], { kind: "yesno", example: "Yes" }), C("rate", "Hourly rate", ["rate", "billable rate"], { kind: "number" }), { ...MEMO, label: "Notes", aliases: ["notes", ...MEMO.aliases, "description"] }],
    create: async (ctx, [r]) => {
      const [employee, contractor] = await Promise.all([ctx.find.employee(str(r.person)).catch(() => null), ctx.find.supplier(str(r.person)).catch(() => null)]);
      const row = await createTime(ctx.companyId, timeBody.parse({ date: str(r.date), durationMinutes: hours(str(r.hours)), employeeId: employee?.id, supplierId: employee ? undefined : contractor?.id, personName: employee || contractor ? undefined : str(r.person), customerId: str(r.customer) ? (await ctx.find.customer(str(r.customer))).id : undefined, projectId: str(r.project) ? (await ctx.find.project(str(r.project))).id : undefined, itemId: str(r.item) ? (await ctx.find.item(str(r.item))).id : undefined, billable: r.billable === true, hourlyRate: num(r.rate), notes: str(r.memo) || undefined }), ctx.actor);
      return { id: String(row.id) };
    },
  },
  employees: {
    title: "Employees", noun: "employee", plural: "employees", needs: ["team:manage"], listPath: "/employees",
    hint: "Contact and job details only. Pay and bank details aren't imported; payroll stays in Excel Edge.",
    columns: [C("firstName", "First name", ["given name"], { required: true, example: "Aline" }), C("lastName", "Last name", ["surname", "family name"], { required: true, example: "Uwase" }), C("email", "Email", ["email address"], { example: "aline@example.com" }), C("phone", "Phone", ["phone numbers", "mobile", "telephone"], { example: "0788 000 000" }), C("jobTitle", "Job title", ["title", "position"]), C("department", "Department", []), C("joiningDate", "Hire date", ["start date", "joining date"], { kind: "date" }), C("nationalId", "National ID", ["id number"]), C("address", "Address", [])],
    create: async (ctx, [r]) => {
      const same = await prisma.employee.findFirst({ where: { companyId: ctx.companyId, firstName: { equals: str(r.firstName), mode: "insensitive" }, lastName: { equals: str(r.lastName), mode: "insensitive" }, ...(str(r.email) ? { email: { equals: str(r.email), mode: "insensitive" } } : {}) } });
      if (same) throw new Error(`${str(r.firstName)} ${str(r.lastName)} is already an employee (${same.employeeNumber})`);
      const row = await saveEmployee(ctx.companyId, randomUUID(), employeeBody.parse(Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))), ctx.actor);
      return { id: String(row.id), number: String(row.employeeNumber) };
    },
  },
  classes: {
    title: "Classes", noun: "class", plural: "classes", needs: ["budget:manage"], listPath: "/dimensions",
    hint: "Turn on classes in Advanced settings to use them on transactions.",
    columns: [C("name", "Class", ["name", "class name", "full name"], { required: true, example: "Retail" }), C("code", "Code", ["short code"], { example: "RET" })],
    create: async (ctx, [r]) => {
      const name = str(r.name).slice(0, 120);
      if (await prisma.dimension.count({ where: { companyId: ctx.companyId, kind: "COST_CENTRE", name: { equals: name, mode: "insensitive" } } })) throw new Error(`${name} already exists`);
      const row = await createDimension(ctx.companyId, { kind: "COST_CENTRE", name, code: (str(r.code) || name).slice(0, 40) }, ctx.actor);
      return { id: row.id, number: row.code };
    },
  },
  locations: {
    title: "Locations", noun: "location", plural: "locations", needs: ["setup:prepare"], listPath: "/branches",
    hint: "Turn on locations in Advanced settings to use them on transactions.",
    columns: [C("name", "Location", ["name", "location name", "branch", "full name"], { required: true, example: "Musanze" }), C("code", "Code", ["short code"], { example: "MUS" })],
    create: async (ctx, [r]) => {
      const row = await createBranch(ctx.companyId, { name: str(r.name).slice(0, 120), code: str(r.code).slice(0, 30) || null }, ctx.actor);
      return { id: row.id, number: row.code };
    },
  },
};
export const importType = (id: string) => (Object.prototype.hasOwnProperty.call(IMPORT_TYPES, id) ? IMPORT_TYPES[id] : undefined);
