import request from "supertest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { syncBranchesFromErp } from "../src/modules/setup/branch.service";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const org = 96985;
const otherOrg = 96986;
type H = Record<string, string>;
let h: H, other: H, companyId: string, customerId: string, supplierId: string, bankId: string, kigali: string, huye: string, expenseAccount: string, categoryId: string;
const send = (method: "post" | "put" | "patch" | "delete", url: string, body: unknown = {}, headers = h) => request(app)[method](`/api/v1${url}`).set(headers).send(body as object);
const ok = async (method: "post" | "put" | "patch" | "delete", url: string, body?: unknown, headers = h) => {
  const r = await send(method, url, body, headers);
  expect(r.body.error, url).toBeUndefined();
  return r.body.data;
};
const get = async (url: string, headers = h) => {
  const r = await request(app).get(`/api/v1${url}`).set(headers);
  expect(r.body.error, url).toBeUndefined();
  return r.body.data;
};
const line = (unitPrice: number, tags: { costCentre?: string; project?: string } = {}, extra: object = {}) => ({ description: "Cement", quantity: 1, unitPrice, ...tags, ...extra });
const ledger = async (sourceDocumentId: string, sourceDocumentType?: string) =>
  (await prisma.glEntry.findMany({ where: { companyId, sourceDocumentId, ...(sourceDocumentType ? { sourceDocumentType } : {}) }, include: { account: { select: { type: true } } } })).map((g) => ({ type: g.account.type as string, class: g.costCentre, project: g.project, branch: g.branchId, net: Number(g.credit) - Number(g.debit) }));
const report = async (slug: string, dates = "from=2026-01-01&to=2026-12-31") => {
  const data = await get(`/books/detail-reports/${slug}?${dates}`);
  const profit = data.rows.at(-1) as Record<string, number> | undefined;
  return Object.fromEntries((data.columns as Array<{ key: string; label: string }>).slice(2).map((c) => [c.label, profit?.[c.key] ?? 0]));
};

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(org);
  await resetCompany(otherOrg);
  h = await activateCompany(app, org, { name: "Tags Ltd", tin: "555444985" });
  other = await activateCompany(app, otherOrg, { name: "Other Tags Ltd", tin: "555444986" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(org) } })).id;
  customerId = (await ok("post", "/ar/customers", { name: "Hotel Ikirezi", customerType: "CREDIT", creditLimit: 1e9 })).id;
  supplierId = (await ok("post", "/ap/suppliers", { name: "Nyabugogo Hardware" })).id;
  // The account that bank receipts are posted to.
  const { defaultBankAccountId } = await prisma.defaultPostingAccounts.findUniqueOrThrow({ where: { companyId } });
  const bankGl = await prisma.account.findUniqueOrThrow({ where: { id: defaultBankAccountId! } });
  bankId = (await prisma.financialAccount.findFirst({ where: { companyId } }))?.id ?? (await prisma.financialAccount.create({ data: { companyId, kind: "BANK", name: "Test bank", glAccountId: bankGl.id, allowOverdraft: true, dateOpened: new Date("2026-01-01"), reconcileFrom: new Date("2026-01-01") } })).id;
  await prisma.financialAccount.update({ where: { id: bankId }, data: { allowOverdraft: true } });
  expenseAccount = (await prisma.account.findFirstOrThrow({ where: { companyId, type: "EXPENSE", isActive: true } })).id;
  for (const [code, name] of [["RETAIL", "Retail"], ["WHOLESALE", "Wholesale"]]) await ok("post", "/books/dimensions", { kind: "COST_CENTRE", code, name });
  kigali = (await ok("post", "/setup/branches", { name: "Kigali" })).id;
  huye = (await ok("post", "/setup/branches", { name: "Huye", externalErpBranchId: "77" })).id;
  categoryId = (await get("/expenses/categories"))[0].id;
  for (const id of ["projectA0001", "projectB0001"]) await ok("put", `/projects/${id}`, { name: id, customerId });
});
afterEach(() => vi.restoreAllMocks());
const code = async (id: string) => (await prisma.project.findUniqueOrThrow({ where: { id } })).code;

describe("class, location and project on documents", () => {
  beforeAll(() => get("/tax/settings"));
  let invoiceId: string;
  it("puts an invoice's classes on its income and its location on every line", async () => {
    const invoice = await ok("post", "/ar/invoices", { customerId, invoiceDate: "2026-03-10", branchId: kigali, lines: [line(1000, { costCentre: "RETAIL" }, { taxCode: "VAT18" }), line(400, { costCentre: "WHOLESALE" }), line(50)] });
    invoiceId = invoice.id;
    expect(Number(invoice.gross)).toBe(1630);
    const rows = await ledger(invoice.id);
    expect(rows.every((r) => r.branch === kigali)).toBe(true);
    const income = rows.filter((r) => r.type === "INCOME");
    expect(income.map((r) => [r.class, r.net]).sort()).toEqual([["RETAIL", 1000], ["WHOLESALE", 400], [null, 50]].sort());
    expect(rows.filter((r) => r.type !== "INCOME").every((r) => r.class === null)).toBe(true);
    expect((await get(`/ar/invoices/${invoice.id}`)).lines[0].costCentre).toBe("RETAIL");
  });

  it("keeps the location when an invoice is corrected, and void leaves nothing on any class or location", async () => {
    await ok("put", `/ar/invoices/${invoiceId}`, { invoiceDate: "2026-03-10", lines: [line(700, { costCentre: "WHOLESALE" })] });
    expect((await prisma.arInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).branchId).toBe(kigali);
    expect(await report("profit-and-loss-by-class")).toEqual({ Retail: 0, Wholesale: 700, "Not specified": 0, Total: 700 });
    await ok("post", `/ar/invoices/${invoiceId}/void`, { reason: "test" });
    expect(await report("profit-and-loss-by-class")).toEqual({ Retail: 0, Wholesale: 0, "Not specified": 0, Total: 0 });
    expect((await report("profit-and-loss-by-location")).Kigali).toBe(0);
  });

  it("carries tags through bills, credits, bank payments, expenses, credit notes and sales receipts", async () => {
    const bill = await ok("post", "/ap/bills", { supplierId, supplierInvoiceNumber: "T-1", billDate: "2026-03-11", branchId: huye, lines: [line(200, { costCentre: "RETAIL" })] });
    expect((await ledger(bill.id)).find((r) => r.class)).toMatchObject({ class: "RETAIL", branch: huye, net: -200 });
    const credit = await ok("post", "/ap/credit-notes", { supplierId, billId: bill.id, noteDate: "2026-03-12", reason: "Damaged", lines: [line(50, { costCentre: "RETAIL" })] });
    expect((await ledger(credit.id)).find((r) => r.class)).toMatchObject({ class: "RETAIL", branch: huye, net: 50 });
    const cheque = await ok("post", "/banking/payments", { financialAccountId: bankId, transactionDate: "2026-03-12", branchId: kigali, lines: [{ accountId: expenseAccount, amount: 30, costCentre: "WHOLESALE" }] });
    expect((await ledger(cheque.id)).find((r) => r.class)).toMatchObject({ class: "WHOLESALE", branch: kigali, net: -30 });
    const receipt = await ok("post", "/ar/sales-receipts", { customerId, date: "2026-03-13", branchId: huye, lines: [line(900, { costCentre: "RETAIL" })] });
    const note = await ok("post", "/ar/credit-notes", { customerId, invoiceId: undefined, noteDate: "2026-03-14", reason: "Return", branchId: huye, lines: [line(100, { costCentre: "RETAIL" })] });
    expect((await ledger(note.id)).find((r) => r.class)).toMatchObject({ class: "RETAIL", branch: huye, net: -100 });
    expect((await ledger(receipt.invoice.id)).find((r) => r.class)).toMatchObject({ branch: huye, net: 900 });
    const expense = await ok("post", "/expenses", { expenseDate: "2026-03-15", categoryId, paymentMode: "IMMEDIATE", financialAccountId: bankId, net: 20, costCentre: "WHOLESALE", branchId: kigali, post: true });
    expect((await ledger(expense.id, "Expense")).every((r) => r.branch === kigali)).toBe(true);
    // 900 - 200 + 50 - 100 retail; -30 - 20 wholesale
    expect(await report("profit-and-loss-by-class")).toEqual({ Retail: 650, Wholesale: -50, "Not specified": 0, Total: 600 });
    expect(await report("profit-and-loss-by-location")).toEqual({ Huye: 650, Kigali: -50, Total: 600 });
    const statements = await get("/books/statements?from=2026-01-01&to=2026-12-31");
    expect(statements.income.profit).toBe(600);
    await ok("post", `/expenses/${expense.id}/reverse`, { reason: "Wrong", reversalDate: "2026-03-16" });
    expect((await ledger(expense.id, "ExpenseReversal")).every((r) => r.branch === kigali)).toBe(true);
    expect((await report("profit-and-loss-by-location")).Kigali).toBe(-30);
  });

  it("treats a branch posted under its ERP id as the same location", async () => {
    const income = await prisma.account.findFirstOrThrow({ where: { companyId, type: "INCOME", isActive: true } });
    const j = await ok("post", "/journals", { journalDate: "2026-03-20", description: "ERP branch id", lines: [{ accountId: expenseAccount, debit: 5, credit: 0, branchId: "77" }, { accountId: income.id, debit: 0, credit: 25, branchId: "77" }, { accountId: expenseAccount, debit: 20, credit: 0, branchId: "77" }] });
    if (j.status !== "POSTED") await prisma.$transaction([]).then(() => ok("post", `/journals/${j.id}/post`, {}));
    const byLocation = (await get("/books/dimensions/report?kind=BRANCH")) as Array<{ name: string; income: number }>;
    expect(byLocation.filter((r) => r.name === "Huye")).toHaveLength(1);
    const tb = async (id: string) => (await get(`/books/trial-balance?branchId=${id}`)).rows.length;
    expect(await tb("77")).toBe(await tb(huye));
    const l = await get(`/gl/accounts/${income.id}?branchId=${huye}`);
    expect(l.entries.some((e: { branchId: string }) => e.branchId === "77")).toBe(true);
  });

  it("copies tags from an estimate to its invoice and from an order to its bill", async () => {
    const estimate = await ok("post", "/commercial/estimate", { customerId, docDate: "2026-04-01", branchId: kigali, projectId: "projectA0001", lines: [line(300, { costCentre: "RETAIL" }), line(60, { project: await code("projectB0001") })] });
    const { converted } = await ok("post", `/commercial/documents/${estimate.id}/convert`, { target: "INVOICE", date: "2026-04-02" });
    const income = (await ledger(converted.id)).filter((r) => r.type === "INCOME");
    expect(income.map((r) => [r.class, r.project, r.branch, r.net]).sort()).toEqual([["RETAIL", await code("projectA0001"), kigali, 300], [null, await code("projectB0001"), kigali, 60]].sort());
    const order = await ok("post", "/commercial/purchase-order", { supplierId, docDate: "2026-04-01", branchId: huye, lines: [line(80, { costCentre: "WHOLESALE" }, { accountId: expenseAccount })] });
    const billed = await ok("post", `/commercial/documents/${order.id}/convert`, { target: "BILL", date: "2026-04-02" });
    expect((await ledger(billed.converted.id)).find((r) => r.class)).toMatchObject({ class: "WHOLESALE", branch: huye, net: -80 });
  });

  it("refuses unknown and inactive tags and another company's location, saving nothing", async () => {
    const before = await prisma.arInvoice.count({ where: { companyId } });
    const foreign = (await ok("post", "/setup/branches", { name: "Musanze" }, other)).id;
    const tryOne = async (body: object) => (await send("post", "/ar/invoices", { customerId, invoiceDate: "2026-04-03", lines: [line(10)], ...body })).body.error as string;
    expect(await tryOne({ branchId: foreign })).toMatch(/location of this company/);
    expect(await tryOne({ lines: [line(10, { costCentre: "NOPE" })] })).toMatch(/NOPE/);
    const closed = await ok("post", "/setup/branches", { name: "Rubavu" });
    await ok("patch", `/setup/branches/${closed.id}`, { isActive: false });
    expect(await tryOne({ branchId: closed.id })).toMatch(/inactive/);
    expect(await prisma.arInvoice.count({ where: { companyId } })).toBe(before);
    expect((await send("post", "/setup/branches", { name: "kigali" })).body.error).toMatch(/already exists/);
  });

  it("keeps locations made here when Excel Edge branches are synced", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify([{ id: 78, name: "Musanze" }]), { status: 200 }));
    await syncBranchesFromErp(companyId, "token", { erpUserId: 1 });
    const state = async (id: string) => (await prisma.companyBranch.findUniqueOrThrow({ where: { id } })).isActive;
    expect(await state(kigali)).toBe(true);
    expect(await state(huye)).toBe(false);
  });
});

describe("projects", () => {
  it("tags the ledger as well as the journal, and leaves a line's own project alone", async () => {
    const [a, b] = [await code("projectA0001"), await code("projectB0001")];
    const before = { a: (await get("/projects/projectA0001/financials")).income, b: (await get("/projects/projectB0001/financials")).income };
    const invoice = await ok("post", "/ar/invoices", { customerId, invoiceDate: "2026-05-01", lines: [line(500), line(40, { project: b })] });
    const link = { links: [{ kind: "invoice", sourceId: invoice.id }] };
    await ok("post", "/projects/projectA0001/links", link);
    const tags = async () => (await ledger(invoice.id)).filter((r) => r.type === "INCOME").map((r) => [r.project, r.net]).sort();
    expect(await tags()).toEqual([[a, 500], [b, 40]].sort());
    expect((await get("/projects/projectA0001/financials")).income - before.a).toBe(500);
    expect((await get("/projects/projectB0001/financials")).income - before.b).toBe(40);
    const byProject = await report("profit-and-loss-by-project", "from=2026-05-01&to=2026-05-31");
    expect(byProject.projectA0001).toBe(500);
    await ok("delete", `/projects/projectA0001/links/invoice/${invoice.id}`);
    expect(await tags()).toEqual([[null, 500], [b, 40]].sort());
    await ok("post", "/projects/projectA0001/links", link);
    await ok("post", `/ar/invoices/${invoice.id}/void`, { reason: "test" });
    expect((await get("/projects/projectA0001/financials")).income).toBe(before.a);
  });

  it("shows labour cost at the rate when time was entered, only to people who may see pay", async () => {
    await ok("put", "/team/employees/employee00001", { firstName: "Aline", lastName: "Uwase", hourlyCost: 2000 });
    const time = await ok("post", "/team/time", { employeeId: "employee00001", projectId: "projectA0001", date: "2026-05-02", durationMinutes: 90 });
    expect(time).not.toHaveProperty("costRate");
    await ok("put", "/team/employees/employee00001", { firstName: "Aline", lastName: "Uwase", hourlyCost: 9000 });
    const full = await get("/projects/projectA0001/financials");
    expect(full).toMatchObject({ labourCost: 3000, uncostedMinutes: 0 });
    expect(full.profitAfterLabour).toBe(full.profit - 3000);
    const late = await ok("put", "/team/employees/employee00002", { firstName: "Eric", lastName: "Mugabo" });
    await ok("post", "/team/time", { employeeId: late.id, projectId: "projectA0001", date: "2026-05-03", durationMinutes: 60 });
    expect((await get("/projects/projectA0001/financials")).uncostedMinutes).toBe(60);
    expect((await ok("put", `/team/employees/${late.id}/cost`, { hourlyCost: 1000, fillPast: true })).filled).toBe(1);
    expect(await get("/projects/projectA0001/financials")).toMatchObject({
      labourCost: 4000,
      uncostedMinutes: 0,
      labourByPerson: [
        { name: "Aline Uwase", minutes: 90, cost: 3000 },
        { name: "Eric Mugabo", minutes: 60, cost: 1000 },
      ],
    });
    expect((await send("put", `/team/employees/${late.id}/cost`, { hourlyCost: 1 }, other)).status).toBe(404);
    const manager = authHeaders(org, "BRANCH_MANAGER", 555);
    const seen = await request(app).get("/api/v1/projects/projectA0001/financials").set(manager);
    expect(seen.body.data ?? {}).not.toHaveProperty("labourCost");
    expect(seen.body.data ?? {}).not.toHaveProperty("labourByPerson");
    expect(JSON.stringify((await request(app).get("/api/v1/team/time").set(manager)).body)).not.toContain("costRate");
    expect(JSON.stringify((await request(app).get("/api/v1/team/employees").set(manager)).body)).not.toContain("hourlyCost");
  });
});
