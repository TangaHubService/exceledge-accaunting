import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const org = 96981;
const otherOrg = 96982;
type H = Record<string, string>;
let h: H, other: H, customerId: string, supplierId: string, companyId: string, bankId: string;
const post = async (url: string, body: unknown, headers = h) => {
  const r = await request(app).post(`/api/v1${url}`).set(headers).send(body as object);
  expect(r.body.error, url).toBeUndefined();
  return r.body.data;
};
const list = (name: string, query = "", headers = h) => request(app).get(`/api/v1/workspace/lists/${name}${query}`).set(headers);
const rowsOf = async (name: string, query = "") => {
  const r = await list(name, query);
  expect(r.status, JSON.stringify(r.body.error)).toBe(200);
  return r.body.data;
};
const line = (unitPrice: number, quantity = 1) => ({ description: "Cement", quantity, unitPrice });

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(org);
  await resetCompany(otherOrg);
  h = await activateCompany(app, org, { name: "Lists Ltd", tin: "555444981" });
  other = await activateCompany(app, otherOrg, { name: "Other Lists Ltd", tin: "555444982" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(org) } })).id;
  customerId = (await post("/ar/customers", { name: "Hotel Ikirezi", customerType: "CREDIT", creditLimit: 1e9 })).id;
  supplierId = (await post("/ap/suppliers", { name: "Nyabugogo Hardware" })).id;
  const accounts = (await request(app).get("/api/v1/banking/accounts").set(h)).body.data as Array<{ id: string; kind: string }>;
  // Cash: the account that took the 500 sales receipt, so it can pay the refund below.
  const { defaultCashAccountId } = await prisma.defaultPostingAccounts.findUniqueOrThrow({ where: { companyId } });
  const bankGl = await prisma.account.findUniqueOrThrow({ where: { id: defaultCashAccountId! } });
  bankId = accounts[0]?.id ?? (await prisma.financialAccount.create({ data: { companyId, kind: "BANK", name: "Test bank", glAccountId: bankGl.id, dateOpened: new Date("2026-01-01"), reconcileFrom: new Date("2026-01-01") } })).id;
});

describe("transaction lists", () => {
  it("shows a sales receipt in its own list and not a normal invoice", async () => {
    await post("/ar/invoices", { customerId, invoiceDate: "2026-03-10", lines: [line(1000)] });
    const { invoice } = await post("/ar/sales-receipts", { customerId, date: "2026-03-11", lines: [line(500)] });
    const data = await rowsOf("sales-receipts");
    expect(data.rows.map((r: { number: string }) => r.number)).toEqual([invoice.invoiceNumber]);
    expect(data.totals.amount).toBe(500);
  });

  it("lists payments with what is still unused, by tab", async () => {
    await post("/ar/receipts", { customerId, receiptDate: "2026-03-12", amount: 300, method: "BANK", allocations: [] });
    const unused = await rowsOf("payments-received", "?tab=unapplied");
    expect(unused.rows).toHaveLength(1);
    expect(unused.totals.open).toBe(300);
    expect((await rowsOf("payments-received")).total).toBe(2);
  });

  it("bill totals equal the payables control account, and paid bills are found under Paid", async () => {
    const bill = (n: string, price: number, dueDate: string) => post("/ap/bills", { supplierId, supplierInvoiceNumber: n, billDate: "2026-03-01", dueDate, lines: [line(price)] });
    const paid = await bill("S-1", 700, "2026-03-05");
    await bill("S-2", 900, "2099-01-01");
    await post("/ap/payments", { supplierId, paymentDate: "2026-03-06", amount: 700, method: "BANK", allocations: [{ billId: paid.id, amount: 700 }] });
    const unpaid = await rowsOf("bills");
    expect(unpaid.rows).toHaveLength(1);
    const control = await prisma.apLedgerEntry.aggregate({ where: { companyId }, _sum: { debit: true, credit: true } });
    expect(unpaid.totals.open).toBe(Number(control._sum.credit ?? 0) - Number(control._sum.debit ?? 0));
    expect((await rowsOf("bills", "?tab=paid")).rows[0].id).toBe(paid.id);
    expect((await rowsOf("bills", "?tab=overdue")).total).toBe(0);
    expect(unpaid.tabs.map((t: { key: string; count: number }) => [t.key, t.count])).toEqual([["unpaid", 1], ["due-soon", 0], ["overdue", 0], ["approval", 0], ["paid", 1], ["all", 2]]);
  });

  it("puts estimates, orders and proposals together and finds them by type, name and amount", async () => {
    for (const [kind, price] of [["estimate", 11800], ["sales-order", 200], ["proposal", 300]] as const)
      await post(`/commercial/${kind}`, { customerId, docDate: "2026-03-15", lines: [line(price)] });
    expect((await rowsOf("estimates")).total).toBe(3);
    expect((await rowsOf("estimates", "?kind=SALES_ORDER")).total).toBe(1);
    expect((await rowsOf("estimates", "?q=ikirezi")).total).toBe(3);
    expect((await rowsOf("estimates", "?q=11%2C800")).rows[0].amount).toBe(11800);
    // % and _ are ordinary characters in a search
    expect((await rowsOf("estimates", "?q=%25")).total).toBe(0);
  });

  it("pages and sorts on the server", async () => {
    const first = await rowsOf("estimates", "?sort=amount&dir=asc&pageSize=2");
    expect(first.rows.map((r: { amount: number }) => r.amount)).toEqual([200, 300]);
    expect(first.pageCount).toBe(2);
    expect((await rowsOf("estimates", "?sort=amount&dir=asc&pageSize=2&page=2")).rows[0].amount).toBe(11800);
  });

  it("lists credit notes, supplier credits, delayed charges and stock adjustments", async () => {
    await post("/ar/credit-notes", { customerId, noteDate: "2026-03-16", reason: "Returned", lines: [line(50)] });
    expect((await rowsOf("customer-credits", "?tab=available")).totals.open).toBe(50);
    await post("/ap/credit-notes", { supplierId, noteDate: "2026-03-16", reason: "Overcharged", lines: [line(40)] });
    expect((await rowsOf("supplier-credits")).totals.open).toBe(40);
    await post("/commercial/delayed-charge", { customerId, docDate: "2026-03-17", lines: [line(75)] });
    await post("/commercial/delayed-credit", { customerId, docDate: "2026-03-17", lines: [line(25)] });
    const unbilled = await rowsOf("unbilled");
    expect(unbilled.totals.amount).toBe(50);
    for (const name of ["stock-adjustments", "goods-received", "purchase-orders", "to-match"]) expect((await rowsOf(name)).total).toBe(0);
  });

  it("exports what is on screen", async () => {
    const csv = await list("estimates", "?kind=ESTIMATE&format=csv");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain("Hotel Ikirezi");
    expect(csv.text).not.toContain("Sales order");
    expect((await list("estimates", "?format=doc")).status).toBe(400);
  });

  it("refuses bad input, other companies and people without access", async () => {
    expect((await list("nothing")).status).toBe(404);
    expect((await list("constructor")).status).toBe(404);
    expect((await list("bills", "?tab=nope")).status).toBe(400);
    expect((await list("bills", "?from=2026-02-31")).status).toBe(400);
    expect((await list("estimates", "?sort=drop")).status).toBe(400);
    expect((await list("estimates", "", authHeaders(org, "SELLER", 555))).status).toBe(403);
    for (const name of ["estimates", "sales-receipts", "payments-received", "customer-credits", "bills", "supplier-credits", "unbilled"]) expect((await list(name, "?tab=all", other)).body.data.total, name).toBe(0);
  });
});

describe("search, menu counts and companies", () => {
  const search = (q: string, headers = h) => request(app).get(`/api/v1/workspace/search?q=${encodeURIComponent(q)}`).set(headers);

  it("finds people, numbers and amounts inside one company", async () => {
    const byName = (await search("ikirezi")).body.data;
    expect(byName.customers[0].name).toBe("Hotel Ikirezi");
    expect(byName.documents.length).toBeGreaterThan(3);
    const byAmount = (await search("11,800")).body.data;
    expect(byAmount.documents.map((d: { list: string }) => d.list)).toEqual(["estimates"]);
    expect((await search("ikirezi", other)).body.data).toEqual({ customers: [], suppliers: [], items: [], documents: [] });
    expect((await search("ikirezi", authHeaders(org, "SELLER", 555))).body.data.documents).toEqual([]);
  });

  it("counts only what is waiting", async () => {
    const counts = async () => (await request(app).get("/api/v1/workspace/menu-counts").set(h)).body.data;
    const before = await counts();
    await prisma.receiptInboxItem.create({ data: { companyId } });
    await prisma.receiptInboxItem.create({ data: { companyId, status: "USED" } });
    const statement = await prisma.bankStatement.create({ data: { companyId, financialAccountId: bankId, fileName: "t.csv", format: "CSV" } });
    await prisma.bankStatementLine.create({ data: { companyId, statementId: statement.id, financialAccountId: bankId, lineNumber: 1, transactionDate: new Date("2026-03-20"), description: "MOMO", amount: -20, fingerprint: "x1" } });
    expect(await counts()).toEqual({ ...before, receipts: before.receipts + 1, toMatch: before.toMatch + 1 });
    expect((await rowsOf("to-match")).rows[0]).toMatchObject({ kind: "MONEY_OUT", amount: -20, partyId: bankId });
  });

  it("lists only the companies in the person's sign-in", async () => {
    const mine = (await request(app).get("/api/v1/workspace/companies").set(h)).body.data;
    expect(mine).toEqual([{ organizationId: org, name: expect.any(String), current: true }]);
  });
});

describe("bill payments, refunds and getting started", () => {
  it("lists supplier payments and opens a refund only inside its own company", async () => {
    const payments = await rowsOf("bill-payments");
    expect(payments.rows).toHaveLength(1);
    expect(payments.rows[0]).toMatchObject({ kind: "BILL_PAYMENT", party: "Nyabugogo Hardware", amount: 700, open: 0 });
    const credit = await post("/ar/credit-notes", { customerId, noteDate: "2026-03-18", reason: "Returned", lines: [line(60)] });
    const made = await post("/ar/refunds", { customerId, refundDate: "2026-03-19", financialAccountId: bankId, amount: 60, method: "BANK", sources: [{ source: "CREDIT_NOTE", sourceId: credit.id, amount: 60 }] });
    const id = made.refund?.id ?? made.id;
    const refund = (await request(app).get(`/api/v1/ar/refunds/${id}`).set(h)).body.data;
    expect(refund).toMatchObject({ amount: 60, customerName: "Hotel Ikirezi", accountName: "Test bank" });
    expect(refund.sources[0].amount).toBe(60);
    expect((await request(app).get(`/api/v1/ar/refunds/${id}`).set(other)).status).toBe(404);
  });

  it("warns before the last financial year ends and stops once the next one exists", async () => {
    const started = async () => (await request(app).get("/api/v1/workspace/getting-started").set(h)).body.data;
    const before = await started();
    expect(before.steps).toMatchObject({ company: true, books: true, bank: true, customer: true, invoice: true, bill: true });
    const last = await prisma.financialYear.findFirstOrThrow({ where: { companyId }, orderBy: { endDate: "desc" } });
    const soon = new Date(Date.now() + 10 * 86_400_000);
    await prisma.financialYear.update({ where: { id: last.id }, data: { endDate: soon } });
    expect((await started()).yearEnding.name).toBe(last.name);
    await prisma.financialYear.update({ where: { id: last.id }, data: { endDate: new Date(Date.now() + 200 * 86_400_000) } });
    expect((await started()).yearEnding).toBeNull();
  });
});
