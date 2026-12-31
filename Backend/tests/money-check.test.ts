import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { netVatLines, presentBySide } from "../src/modules/books/reports.service";
import { prisma } from "../src/lib/prisma";
import { activateCompany, resetCompany } from "./helpers";

/**
 * The money check from docs/PLAN.md: the same eight steps and expected figures at the end of every phase. These are the
 * figures for non-stock items, with purchases expensed. Never change an expected number to make this pass.
 */
const app = createApp();
const orgId = 96970;
let h: Record<string, string>;
const send = async (method: "get" | "post", url: string, body?: object) => {
  const res = await request(app)[method](`/api/v1${url}`).set(h).send(body);
  expect(res.status, `${url}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body.data;
};
const post = (url: string, body: object = {}) => send("post", url, body);
const get = (url: string) => send("get", url);

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(orgId);
  h = await activateCompany(app, orgId, { name: "Money Check", tin: "555444970" });
  await get("/tax/settings");
  const company = await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } });
  const account = async (code: string) => (await prisma.account.findFirstOrThrow({ where: { companyId: company.id, code } })).id;
  const bank = (await post("/banking/accounts", { kind: "BANK", name: "Bank", dateOpened: "2026-03-01" })).id;
  const supplierId = (await post("/ap/suppliers", { name: "Supplier", creditPeriodDays: 30 })).id;
  const customerId = (await post("/ar/customers", { name: "Customer", customerType: "CREDIT", creditLimit: 1e9 })).id;
  const purchases = await account("5200");
  const bill = (supplierInvoiceNumber: string, billDate: string, unitPrice: number) =>
    post("/ap/bills", { supplierId, supplierInvoiceNumber, billDate, lines: [{ description: "Cement", quantity: 10, unitPrice, taxCode: "VATIN", accountId: purchases }] });
  const sale = (quantity: number) => [{ description: "Cement", quantity, unitPrice: 20_000, taxCode: "VAT18" }];

  await post("/banking/receipts", { financialAccountId: bank, transactionDate: "2026-03-01", lines: [{ accountId: await account("3000"), amount: 5_000_000 }] });
  const bill1 = await bill("B1", "2026-03-02", 10_000);
  const bill2 = await bill("B2", "2026-03-03", 12_000);
  const invoice1 = await post("/ar/invoices", { customerId, invoiceDate: "2026-03-04", lines: sale(12) });
  const invoice2 = await post("/ar/invoices", { customerId, invoiceDate: "2026-03-05", lines: sale(3) });
  expect([bill1.gross, bill2.gross, invoice1.gross, invoice2.gross].map(Number)).toEqual([118_000, 141_600, 283_200, 70_800]);
  await post("/ar/credit-notes", { customerId, invoiceId: invoice2.id, noteDate: "2026-03-06", reason: "Returned", lines: sale(3) });
  await post("/ar/receipts", { customerId, receiptDate: "2026-03-07", method: "BANK", financialAccountId: bank, amount: 200_000, allocations: [{ invoiceId: invoice1.id, amount: 200_000 }] });
  await post("/ap/payments", { supplierId, paymentDate: "2026-03-08", method: "BANK", financialAccountId: bank, amount: 118_000, allocations: [{ billId: bill1.id, amount: 118_000 }] });
  const category = (await get("/expenses/categories"))[0].id;
  await post("/expenses", { expenseDate: "2026-03-09", categoryId: category, expenseAccountId: await account("6140"), paymentMode: "IMMEDIATE", financialAccountId: bank, net: 50_000, submit: true, post: true });
});

describe("Money check", () => {
  it("shows the expected figures on every report", async () => {
    const s = await get("/books/statements?from=2026-01-01&to=2026-03-31");
    expect(s.income).toMatchObject({ totalRevenue: 240_000, totalCostOfSales: 220_000, profit: -30_000 });
    expect(s.position).toMatchObject({ totalAssets: 5_115_200, totalLiabilities: 145_200, balanced: true });
    const line = (rows: Array<{ code: string; amount: number }>, code: string) => rows.find((r) => r.code === code)?.amount;
    expect(line(s.position.assets, "1200")).toBe(83_200);
    expect(line(s.position.liabilities, "2100")).toBe(141_600);
    expect(line(s.position.liabilities, "2200")! + line(s.position.liabilities, "1400")!).toBe(3_600);
    expect(s.cashFlow.cashChange).toBe(5_032_000);
    expect((await get("/banking/cash-position")).totals.closing).toBe(5_032_000);
    expect((await get("/tax/reports/vat?from=2026-03-01&to=2026-03-31")).totals.net).toBe(3_600);
    expect((await get("/ar/ageing?asOf=2026-03-31")).total).toBe(83_200);
    expect((await get("/ap/ageing?asOf=2026-03-31")).total).toBe(141_600);
    expect((await post("/books/integrity/run")).errors).toBe(0);
  });
});

describe("VAT on the balance sheet", () => {
  const line = (accountId: string, amount: number) => ({ accountId, code: accountId, name: accountId, amount, comparative: 0, classification: "CURRENT" as const });

  it("sits with the assets when RRA owes the company, and leaves the net unchanged", () => {
    const assets = [line("bank", 100), line("in", 50)];
    const liabilities = [line("ap", 30), line("out", 20)];
    netVatLines(assets, liabilities, "in", "out");
    expect(assets.map((l) => [l.accountId, l.amount])).toEqual([["bank", 100], ["in", 50], ["out", -20]]);
    expect(liabilities.map((l) => l.accountId)).toEqual(["ap"]);
  });

  it("changes nothing when only one side has a balance", () => {
    const assets = [line("in", 50)];
    const liabilities = [line("ap", 30)];
    netVatLines(assets, liabilities, "in", "out");
    expect([assets.length, liabilities.length]).toEqual([1, 1]);
  });
});

describe("balances on the wrong side of the balance sheet", () => {
  const line = (accountId: string, amount: number, comparative = 0, isCash = false) => ({ accountId, code: accountId, name: accountId, amount, comparative, classification: "CURRENT" as const, isCash });

  it("shows an overdrawn bank as owed and a supplier advance as owned, column by column", () => {
    const assets = [line("bank", -886_000, 100, true), line("till", 300, 0, true)];
    const liabilities = [line("advances", -500_000)];
    presentBySide(assets, liabilities, "advances");
    expect(assets.map((l) => [l.name, l.amount, l.comparative])).toEqual([["bank", 0, 100], ["till", 300, 0], ["advances", 500_000, 0]]);
    expect(liabilities.map((l) => [l.name, l.amount, l.comparative])).toEqual([["bank (overdrawn)", 886_000, 0]]);
  });
});
