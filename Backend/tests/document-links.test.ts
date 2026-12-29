import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const orgId = 95983;
const otherOrgId = 95984;
let admin: Record<string, string> = {};
let other: Record<string, string> = {};
let companyId = "";
let expenseAccount = "";
const ids: Record<string, string> = {};
const send = (path: string, body: unknown, headers = admin) => request(app).post(`/api/v1${path}`).set(headers).send(body as object);
const get = (path: string, headers = admin) => request(app).get(`/api/v1${path}`).set(headers);
async function ok(path: string, body: unknown) {
  const res = await send(path, body);
  expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body.data;
}
/** Every entry a document lists must name that document as what made it. */
async function roundTrip(kind: string, id: string, count: number) {
  const res = await get(`/journals/for/${kind}/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.data, `${kind} entries`).toHaveLength(count);
  for (const j of res.body.data) {
    const sum = (k: "debit" | "credit") => j.lines.reduce((s: number, l: Record<string, number>) => s + l[k]!, 0);
    expect(sum("debit")).toBeCloseTo(sum("credit"), 2);
    expect((await get(`/journals/${j.id}`)).body.data.source, `${kind} ${j.description}`).toMatchObject({ kind, id });
  }
  return res.body.data;
}

beforeAll(async () => {
  await resetCompany(orgId);
  await resetCompany(otherOrgId);
  admin = await activateCompany(app, orgId, { name: "Links Co", tin: "959830001" });
  other = await activateCompany(app, otherOrgId, { name: "Links Other", tin: "959840002" });
  companyId = (await prisma.company.findFirstOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
  ids.customer = (await ok("/ar/customers", { name: "Buyer", customerType: "CREDIT", creditLimit: 1e9 })).id;
  ids.supplier = (await ok("/ap/suppliers", { name: "Seller" })).id;
  ids.bank = (await ok("/banking/accounts", { kind: "BANK", name: "BK", openingBalance: 1_000_000, dateOpened: "2026-01-01" })).id;
  expenseAccount = (await prisma.account.findFirstOrThrow({ where: { companyId, type: "EXPENSE", allowManualPost: true, systemProtected: false, children: { none: {} } } })).id;
});

const line = (unitPrice: number, over: Record<string, unknown> = {}) => ({ description: "Work", quantity: 1, unitPrice, ...over });

describe("an entry leads to its document and back", () => {
  it("works for sales, with a correction and a void", async () => {
    const inv = await ok("/ar/invoices", { customerId: ids.customer, invoiceDate: "2026-05-01", lines: [line(1000)] });
    ids.invoice = inv.id;
    await roundTrip("INVOICE", inv.id, 1);
    const pay = await ok("/ar/receipts", { customerId: ids.customer, receiptDate: "2026-05-02", method: "BANK", financialAccountId: ids.bank, amount: 400 });
    await ok(`/ar/receipts/${pay.id}/reverse`, {});
    await roundTrip("PAYMENT", pay.id, 2);
    const note = await ok("/ar/credit-notes", { customerId: ids.customer, noteDate: "2026-05-03", reason: "Rebate", lines: [line(50)] });
    await roundTrip("CREDIT_NOTE", note.id, 1);
    const voided = await ok("/ar/invoices", { customerId: ids.customer, invoiceDate: "2026-05-01", lines: [line(70)] });
    await ok(`/ar/invoices/${voided.id}/void`, {});
    await roundTrip("INVOICE", voided.id, 2);
  });

  it("works for purchases, expenses and bank transactions", async () => {
    const bill = await ok("/ap/bills", { supplierId: ids.supplier, billDate: "2026-05-01", lines: [line(300, { accountId: expenseAccount })] });
    await ok(`/ap/bills/${bill.id}/void`, { reason: "Wrong supplier" });
    await roundTrip("BILL", bill.id, 2);
    const credit = await ok("/ap/credit-notes", { supplierId: ids.supplier, noteDate: "2026-05-01", reason: "Return", lines: [line(20, { accountId: expenseAccount })] });
    await roundTrip("SUPPLIER_CREDIT", credit.id, 1);
    const cheque = await ok("/banking/payments", { financialAccountId: ids.bank, transactionDate: "2026-05-04", lines: [{ accountId: expenseAccount, amount: 90 }] });
    await ok(`/banking/transactions/${cheque.id}/reverse`, { reason: "Mistake", reversalDate: "2026-05-05" });
    await roundTrip("BANK", cheque.id, 2);
    const category = (await get("/expenses/categories")).body.data[0];
    const expense = await ok("/expenses", { expenseDate: "2026-05-06", categoryId: category.id, paymentMode: "IMMEDIATE", financialAccountId: ids.bank, net: 45, description: "Taxi" });
    if ((await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } })).status !== "POSTED") await ok(`/expenses/${expense.id}/post`, {});
    await roundTrip("EXPENSE", expense.id, 1);
  });

  it("names nothing for a manual journal, and hides documents the person may not see", async () => {
    const j = await ok("/journals", { journalDate: "2026-05-07", lines: [{ accountId: expenseAccount, debit: 5, credit: 0 }, { accountId: expenseAccount, debit: 0, credit: 5 }] });
    expect((await get(`/journals/${j.id}`)).body.data.source).toBeNull();
    expect((await get(`/journals/for/INVOICE/${ids.invoice}`, other)).status).toBe(404);
    expect((await get(`/journals/for/constructor/${ids.invoice}`)).status).toBe(404);
    expect((await get(`/journals/for/INVOICE/${ids.invoice}`, authHeaders(orgId, "SELLER"))).status).toBe(403);
  });
});
