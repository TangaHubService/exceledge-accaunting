import ExcelJS from "exceljs";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { IMPORT_TYPES } from "../src/modules/imports/import-types";
import { readDate, readNumber } from "../src/modules/imports/imports.service";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const [orgId, otherOrgId] = [95701, 95702];
let admin: Record<string, string> = {};
let other: Record<string, string> = {};
let companyId = "";
let expense = { id: "", code: "", name: "" };
let revenueLike = { id: "", code: "", name: "" };

const post = (path: string, body: unknown, headers = admin) => request(app).post(`/api/v1${path}`).set(headers).send(body as object);
async function made(path: string, body: unknown, headers = admin) {
  const res = await post(path, body, headers);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
}
type Rows = Array<Record<string, string>>;
async function run(type: string, rows: Rows, over: object = {}, headers = admin) {
  const res = await post(`/imports/${type}`, { rows, ...over }, headers);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.data as { succeeded: number; failed: number; results: Array<{ row: number; ok: boolean; error?: string }> };
}
const errors = (r: Awaited<ReturnType<typeof run>>) => r.results.filter((x) => !x.ok).map((x) => x.error);
const clean = (r: Awaited<ReturnType<typeof run>>, n: number) => expect([errors(r), r.succeeded]).toEqual([[], n]);
const day = "2026-02-10";

beforeAll(async () => {
  await resetCompany(orgId);
  await resetCompany(otherOrgId);
  admin = await activateCompany(app, orgId, { name: "Import Co", tin: "957010001" });
  other = await activateCompany(app, otherOrgId, { name: "Import Other", tin: "957020002" });
  companyId = (await prisma.company.findFirstOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
  await made("/ar/customers", { name: "Kigali Shop", customerType: "CREDIT", creditLimit: 9_000_000 });
  await made("/ar/customers", { name: "Only Theirs", customerType: "CREDIT", creditLimit: 9_000_000 }, other);
  await made("/ap/suppliers", { name: "Musanze Mill" });
  await made("/banking/accounts", { kind: "BANK", name: "BK", openingBalance: 5_000_000, dateOpened: "2026-01-01" });
  await made("/banking/accounts", { kind: "CASH", name: "Till", openingBalance: 500_000, dateOpened: "2026-01-01" });
  const accounts = await prisma.account.findMany({ where: { companyId, type: "EXPENSE", allowManualPost: true, systemProtected: false, children: { none: {} } }, take: 2, orderBy: { code: "asc" } });
  [expense, revenueLike] = accounts;
});

describe("reading what a file says", () => {
  it("reads dates in the order chosen and refuses impossible ones", () => {
    expect(readDate("03/02/2026", "DMY")).toBe("2026-02-03");
    expect(readDate("03/02/2026", "MDY")).toBe("2026-03-02");
    expect(readDate("2026-02-03", "DMY")).toBe("2026-02-03");
    expect(() => readDate("31/02/2026", "DMY")).toThrow("real date");
    expect(() => readDate("13/25/2026", "DMY")).toThrow("real date");
    expect(() => readDate("soon", "YMD")).toThrow("isn't a date");
  });
  it("reads amounts and never turns text into zero", () => {
    expect([readNumber("1,250,000.50"), readNumber("(500)"), readNumber("-5"), readNumber("RWF 3 000")]).toEqual([1250000.5, -500, -5, 3000]);
    for (const bad of ["1,5", "abc", "12.3.4", "1e5"]) expect(() => readNumber(bad), bad).toThrow("isn't a number");
  });
});

describe("imports", () => {
  it("checks without saving, saves, then refuses the same file again", async () => {
    const rows = [
      { number: "SR-1", date: day, customer: "kigali shop", bank: "BK", description: "Design", quantity: "2", unitPrice: "1,000" },
      { number: "SR-1", date: day, customer: "Kigali Shop", bank: "BK", description: "Printing", amount: "500" },
      { number: "SR-2", date: day, customer: "Kigali Shop", bank: "Till", method: "Cash", amount: "700" },
    ];
    const check = await run("sales-receipts", rows, { dryRun: true });
    clean(check, 2);
    expect(await prisma.arInvoice.count({ where: { companyId } })).toBe(0);
    clean(await run("sales-receipts", rows), 2);
    const receipts = await prisma.arInvoice.findMany({ where: { companyId, isSalesReceipt: true }, orderBy: { gross: "desc" } });
    expect(receipts.map((r) => Number(r.gross))).toEqual([2500, 700]);
    const again = await run("sales-receipts", rows);
    expect(again.succeeded).toBe(0);
    expect(errors(again)[0]).toMatch(/Already imported/);
    expect(await prisma.arInvoice.count({ where: { companyId } })).toBe(2);
    clean(await run("sales-receipts", [rows[2]], { again: true }), 1);
  });

  it("saves the good documents and leaves a broken one out whole", async () => {
    const result = await run("estimates", [
      { number: "E-1", date: day, customer: "Kigali Shop", description: "Good", amount: "100" },
      { number: "E-2", date: day, customer: "Kigali Shop", description: "First line", amount: "100" },
      { number: "E-2", date: day, customer: "Kigali Shop", description: "Second line", amount: "lots" },
      { number: "E-3", date: day, customer: "Nobody Ltd", amount: "100" },
      { number: "E-4", date: day, customer: "Only Theirs", amount: "100" },
      { number: "E-5", date: day, customer: "Kigali Shop", quantity: "3", unitPrice: "10", amount: "31" },
      { number: "E-6", date: day, amount: "10" },
    ]);
    expect(result.succeeded).toBe(1);
    expect(result.results.map((r) => [r.row, r.error ?? "ok"])).toEqual([
      [2, "ok"],
      [3, "Row 4 of E-2 has a problem, so all of it is left out"],
      [4, "lots isn't a number; write it like 1250000.50"],
      [5, "Nobody Ltd isn't in the list of customers"],
      [6, "Only Theirs isn't in the list of customers"],
      [7, "3 × 10 is 30, not 31"],
      [8, "Customer is required"],
    ]);
    expect((await prisma.commercialDocument.findMany({ where: { companyId } })).map((d) => d.number)).toEqual(["E-1"]);
  });

  it("settles invoices and bills with imported payments and keeps the rest as credit", async () => {
    const customer = await prisma.customer.findFirstOrThrow({ where: { companyId, name: "Kigali Shop" } });
    const supplier = await prisma.supplier.findFirstOrThrow({ where: { companyId, name: "Musanze Mill" } });
    const invoice = await made("/ar/invoices", { customerId: customer.id, invoiceDate: day, dueDate: day, lines: [{ description: "Work", quantity: 1, unitPrice: 10_000 }] });
    await made("/ap/bills", { supplierId: supplier.id, supplierInvoiceNumber: "MM-7", billDate: day, dueDate: day, lines: [{ description: "Flour", quantity: 1, unitPrice: 8_000, accountId: expense.id }] });
    clean(await run("receive-payments", [
      { number: "P1", date: day, customer: "Kigali Shop", invoice: invoice.invoiceNumber, amount: "10000", bank: "BK", method: "MoMo" },
      { number: "P1", date: day, customer: "Kigali Shop", amount: "500", bank: "BK" },
    ]), 1);
    clean(await run("bill-payments", [{ number: "B1", date: day, supplier: "Musanze Mill", bill: "MM-7", amount: "3000", bank: "BK", method: "Bank transfer" }]), 1);
    const paid = await prisma.arInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(Number(paid.amountPaid)).toBe(10_000);
    expect(Number((await prisma.arReceipt.findFirstOrThrow({ where: { companyId, reference: "P1" } })).unallocated)).toBe(500);
    expect(Number((await prisma.apBill.findFirstOrThrow({ where: { companyId, supplierInvoiceNumber: "MM-7" } })).amountPaid)).toBe(3000);
    expect(errors(await run("receive-payments", [{ number: "P2", date: day, customer: "Kigali Shop", invoice: "INV-404", amount: "1", bank: "BK" }]))[0]).toContain("INV-404 isn't recorded");
  });

  it("imports every other type through its own service", async () => {
    const money = { date: day, account: expense.code, amount: "1000", party: "Shell", description: "Fuel" };
    clean(await run("credit-notes", [{ number: "C1", date: day, customer: "Kigali Shop", description: "Return", amount: "200" }]), 1);
    clean(await run("refund-receipts", [{ number: "R1", date: day, customer: "Kigali Shop", bank: "BK", description: "Return", amount: "150" }]), 1);
    clean(await run("supplier-credits", [{ number: "SC1", date: day, supplier: "Musanze Mill", account: expense.name, description: "Short delivery", amount: "300" }]), 1);
    clean(await run("purchase-orders", [{ number: "PO-9", date: day, until: "2026-03-01", supplier: "Musanze Mill", account: expense.code, description: "Bags", quantity: "10", unitPrice: "50" }]), 1);
    clean(await run("cheques", [{ ...money, number: "000123", bank: "BK" }, { ...money, number: "000123", bank: "BK", account: revenueLike.code, amount: "400" }]), 1);
    clean(await run("credit-card-charges", [{ ...money, number: "CC1", bank: "BK" }]), 1);
    clean(await run("credit-card-credits", [{ ...money, number: "CC2", bank: "BK" }]), 1);
    clean(await run("cash-purchases", [{ ...money, number: "CP1", bank: "Till" }]), 1);
    clean(await run("deposits", [{ ...money, number: "D1", bank: "BK" }]), 1);
    clean(await run("transfers", [{ number: "T1", date: day, from: "BK", to: "Till", amount: "2500" }]), 1);
    clean(await run("classes", [{ name: "Retail", code: "RET" }, { name: "Wholesale" }]), 2);
    clean(await run("locations", [{ name: "Musanze", code: "MUS" }]), 1);
    clean(await run("employees", [{ firstName: "Aline", lastName: "Uwase", email: "aline@example.com", joiningDate: "2025-05-01" }]), 1);
    clean(await run("time-activities", [{ date: day, person: "Aline Uwase", hours: "1:30", memo: "Visit" }, { date: day, person: "Someone Else", hours: "2.25" }]), 2);
    const cheque = await prisma.bankTransaction.findFirstOrThrow({ where: { companyId, chequeNumber: "000123" } });
    expect(Number(cheque.amount)).toBe(1400);
    const times = await prisma.timeActivity.findMany({ where: { companyId }, orderBy: { durationMinutes: "asc" } });
    expect(times.map((t) => [t.personName, t.durationMinutes, Boolean(t.employeeId)])).toEqual([["Aline Uwase", 90, true], ["Someone Else", 135, false]]);
    expect(errors(await run("classes", [{ name: "retail" }]))).toEqual(["retail already exists"]);

    const totals = await prisma.glEntry.aggregate({ where: { companyId }, _sum: { debit: true, credit: true } });
    expect(Number(totals._sum.debit)).toBeCloseTo(Number(totals._sum.credit), 4);
    for (const kind of ["ar", "ap"]) {
      const run = await request(app).get(`/api/v1/${kind}/ageing?asOf=2026-12-31`).set(admin);
      expect(run.status).toBe(200);
    }
  });

  it("imports stock adjustments, up and down", async () => {
    const owner = await request(app).put("/api/v1/setup/inventory-settings").set(other).send({ stockOwner: "ACCOUNTING", valuationMethod: "WEIGHTED_AVERAGE" });
    expect(owner.status, JSON.stringify(owner.body)).toBe(200);
    const item = await made("/inventory/items", { sku: "CEM", name: "Cement 50kg", type: "INVENTORY" }, other);
    const row = { date: day, account: expense.code, item: "CEM" };
    clean(await run("stock-adjustment", [{ ...row, number: "A1", reason: "Count", change: "10", unitCost: "9000" }], {}, other), 1);
    clean(await run("stock-adjustment", [{ ...row, number: "A2", reason: "Damaged", change: "-4" }], {}, other), 1);
    const balances = await prisma.inventoryBalance.findMany({ where: { itemId: item.id } });
    expect(balances.map((b) => [Number(b.quantity), Number(b.value)])).toEqual([[6, 54_000]]);
  });

  it("covers every catalogue type, each needing the rights of its form", async () => {
    expect(Object.keys(IMPORT_TYPES)).toHaveLength(19);
    const seller = authHeaders(orgId, "SELLER", 555);
    for (const [id, type] of Object.entries(IMPORT_TYPES)) {
      expect((await request(app).get(`/api/v1/imports/${id}`).set(admin)).body.data.columns.length, id).toBe(type.columns.length);
      expect((await post(`/imports/${id}`, { rows: [{}] }, seller)).status, id).toBe(403);
    }
    expect((await post("/imports/__proto__", { rows: [{}] })).status).toBe(404);
    expect((await post("/imports/nothing", { rows: [{}] })).status).toBe(404);
  });

  it("refuses a closed period and keeps another company's import separate", async () => {
    expect(errors(await run("deposits", [{ number: "OLD", date: "2019-01-01", bank: "BK", account: expense.code, amount: "5" }]))[0]).toMatch(/period|year/i);
    clean(await run("classes", [{ name: "Retail" }], {}, other), 1);
  });

  it("compares another system's reports with these books", async () => {
    const compare = async (kind: string, rows: object[]) => (await post("/imports/compare", { kind, asOf: "2026-12-31", rows })).body.data;
    const ours = await compare("trial-balance", [{ name: "TOTAL", debit: "1", credit: "1" }]);
    expect(ours.matches).toBe(false);
    // A trial balance adds up to nothing: debits less credits.
    expect(ours.totals.ours).toBe(0);
    const same = ours.rows.map((r: { name: string; ours: number }) => ({ name: r.name, debit: r.ours > 0 ? String(r.ours) : "", credit: r.ours < 0 ? String(-r.ours) : "" }));
    expect(await compare("trial-balance", same)).toMatchObject({ matches: true, different: 0, problems: [] });
    same[0] = { ...same[0], debit: String(Number(same[0].debit || 0) + 5) };
    const off = await compare("trial-balance", [...same, { name: "Mystery account", debit: "3" }]);
    expect(off).toMatchObject({ matches: false, different: 1, problems: [{ name: "Mystery account" }] });
    expect(off.rows[0]).toMatchObject({ name: same[0].name, difference: -5 });

    const owed = (await compare("customers", [{ name: "Kigali Shop", balance: "0" }])).rows;
    expect(await compare("customers", [{ name: "Kigali Shop", balance: String(owed[0].ours) }, { name: "Total", balance: "9" }])).toMatchObject({ matches: true });
    expect((await post("/imports/compare", { kind: "customers", asOf: "2026-12-31", rows: [{ name: "x" }] }, authHeaders(orgId, "SELLER", 555))).status).toBe(403);
  });

  it("reads an Excel file", async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet("Classes").addRows([["Report"], [], ["Class", "Code"], ["Online", "ONL"]]);
    const data = Buffer.from(await book.xlsx.writeBuffer()).toString("base64");
    expect((await post("/imports/read", { data })).body.data.rows).toEqual([["Report"], [], ["Class", "Code"], ["Online", "ONL"]]);
    expect((await post("/imports/read", { data: "aGVsbG8=" })).status).toBe(400);
  });
});
