import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sentMail } from "../src/lib/mailer";
import { prisma } from "../src/lib/prisma";
import { activateCompany, resetCompany } from "./helpers";

const app = createApp();
const orgId = 96958;
let h: Record<string, string>;
let companyId: string;
let expenseAccount: string;
const post = (url: string, body: unknown = {}) => request(app).post(`/api/v1${url}`).set(h).send(body as object);
const put = (url: string, body: unknown) => request(app).put(`/api/v1${url}`).set(h).send(body as object);
const get = (url: string) => request(app).get(`/api/v1${url}`).set(h);
const settings = (section: string, values: Record<string, unknown>) => put(`/workspace/records/settings/${section}`, { values });
const supplier = async (name: string, extra = {}) => (await post("/ap/suppliers", { name, creditPeriodDays: 0, ...extra })).body.data.id as string;
const customer = async (name: string) => (await post("/ar/customers", { name, customerType: "CREDIT", creditLimit: 1e9 })).body.data.id as string;
let n = 0;
const bill = (supplierId: string, extra: Record<string, unknown> = {}, line: Record<string, unknown> = {}) =>
  post("/ap/bills", { supplierId, supplierInvoiceNumber: `S-${++n}`, billDate: "2026-03-10", lines: [{ description: "Cement", quantity: 1, unitPrice: 1000, accountId: expenseAccount, ...line }], ...extra });
const errors = async () => (await post("/books/integrity/run")).body.data.errors;

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(orgId);
  h = await activateCompany(app, orgId, { name: "Expense Settings", tin: "555444958" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
  expenseAccount = (await prisma.account.findFirstOrThrow({ where: { companyId, type: "EXPENSE", isActive: true, allowAutoPost: true } })).id;
});

describe("Bill tags and default terms", () => {
  it("refuses tags until turned on, then keeps them and filters by them", async () => {
    const s = await supplier("Tag Supplies");
    expect((await bill(s, { tags: ["site-a"] })).body.error).toMatch(/Turn on tags/);
    await settings("expenses-bills", { billTags: true });
    const made = await bill(s, { tags: ["site-a", "Site-A", "fuel"] });
    expect(made.status).toBe(201);
    expect(made.body.data.tags).toEqual(["site-a", "fuel"]);
    await bill(s);
    const listed = (await get("/ap/bills?status=ALL&tag=fuel")).body.data;
    expect(listed.map((b: { id: string }) => b.id)).toEqual([made.body.data.id]);
  });

  it("dates bills by the default terms only when the supplier has none", async () => {
    const plain = await supplier("No Terms Ltd");
    const own = await supplier("Own Terms Ltd", { creditPeriodDays: 30 });
    expect((await bill(plain)).body.data.dueDate.slice(0, 10)).toBe("2026-03-10");
    await settings("expenses-bills", { billTags: true, terms: "Net 15" });
    expect((await bill(plain)).body.data.dueDate.slice(0, 10)).toBe("2026-03-25");
    expect((await bill(own)).body.data.dueDate.slice(0, 10)).toBe("2026-04-09");
    expect((await bill(plain, { dueDate: "2026-03-12" })).body.data.dueDate.slice(0, 10)).toBe("2026-03-12");
  });
});

describe("Costs by customer and billable expenses", () => {
  it("charges a billable cost on one invoice only, and frees it when that invoice is voided", async () => {
    const s = await supplier("Hardware Co");
    const c = await customer("Client One");
    const other = await customer("Client Two");
    expect((await bill(s, {}, { customerId: c })).body.error).toMatch(/tracking expenses by customer/);
    await settings("expenses-bills", { byCustomer: true });
    expect((await bill(s, {}, { customerId: c, billable: true })).body.error).toMatch(/Turn on billable/);
    await settings("expenses-bills", { byCustomer: true, billable: true });
    expect((await bill(s, {}, { billable: true })).body.error).toMatch(/Choose the customer/);
    const made = await bill(s, {}, { customerId: c, billable: true, unitPrice: 2500 });
    expect(made.status).toBe(201);

    const unbilled = (await get(`/purchases/customers/${c}/unbilled`)).body.data;
    expect(unbilled).toHaveLength(1);
    expect(unbilled[0]).toMatchObject({ amount: 2500, billable: true, invoiceId: null });
    const lineId = unbilled[0].lineId;

    const charge = (customerId: string) => post("/ar/invoices", { customerId, invoiceDate: "2026-03-15", lines: [{ description: "Cement for your site", quantity: 1, unitPrice: 2750, billableLineId: lineId }] });
    expect((await charge(other)).body.error).toMatch(/another customer/);
    const inv = await charge(c);
    expect(inv.status).toBe(201);
    const before = await prisma.arInvoice.count({ where: { companyId } });
    expect((await charge(c)).body.error).toMatch(/already charged/);
    expect(await prisma.arInvoice.count({ where: { companyId } })).toBe(before);
    expect((await get(`/purchases/customers/${c}/unbilled`)).body.data).toHaveLength(0);
    expect((await get(`/purchases/customers/${c}/costs`)).body.data[0]).toMatchObject({ invoiceNumber: inv.body.data.invoiceNumber });

    expect((await post(`/ap/bills/${made.body.data.id}/void`, { reason: "Wrong" })).body.error).toMatch(/void that invoice first/);
    expect((await post(`/ar/invoices/${inv.body.data.id}/void`, { reason: "Redo" })).status).toBe(200);
    expect((await get(`/purchases/customers/${c}/unbilled`)).body.data).toHaveLength(1);
    expect((await charge(c)).status).toBe(201);
    expect(await errors()).toBe(0);
  });
});

describe("Purchase orders and supplier emails", () => {
  it("refuses new purchase orders while turned off, and emails them with the default message", async () => {
    const s = await supplier("Order Supplies", { email: "orders@supplier.rw" });
    const lines = [{ description: "Bricks", quantity: 100, unitPrice: 50, accountId: expenseAccount }];
    await settings("expenses-po", { use: false });
    expect((await post("/commercial/purchase-order", { supplierId: s, docDate: "2026-03-01", lines })).status).toBe(409);
    await settings("expenses-po", { use: true });
    const po = await post("/commercial/purchase-order", { supplierId: s, docDate: "2026-03-01", lines });
    expect(po.status).toBe(201);
    const pdf = await get(`/purchases/purchase-orders/${po.body.data.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.body.toString("latin1")).toContain("Bricks");

    await settings("expenses-messages", { email: "Please deliver before Friday." });
    expect((await post(`/purchases/purchase-orders/${po.body.data.id}/email`, {})).status).toBe(200);
    const mail = sentMail[sentMail.length - 1];
    expect(mail.to).toBe("orders@supplier.rw");
    expect(mail.text).toContain("Please deliver before Friday.");
    expect(mail.attachments[0]).toMatch(/purchase-order/);

    const b = (await bill(s)).body.data;
    const pay = await post("/ap/payments", { supplierId: s, paymentDate: "2026-03-20", method: "CASH", amount: 1000, allocations: [{ billId: b.id, amount: 1000 }] });
    expect(pay.status).toBe(201);
    expect((await post(`/purchases/payments/${pay.body.data.id}/email`, {})).status).toBe(200);
    expect(sentMail[sentMail.length - 1].text).toContain("Please deliver before Friday.");
  });
});
