import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const orgId = 97311;
const otherOrgId = 97312;
let h: Record<string, string>;
let other: Record<string, string>;
let companyId: string;
const post = (url: string, body: unknown = {}, headers = h) => request(app).post(`/api/v1${url}`).set(headers).send(body as object);
const put = (url: string, body: unknown, headers = h) => request(app).put(`/api/v1${url}`).set(headers).send(body as object);
const del = (url: string, headers = h) => request(app).delete(`/api/v1${url}`).set(headers);
const get = (url: string, headers = h) => request(app).get(`/api/v1${url}`).set(headers);
const settings = (section: string, values: Record<string, unknown>) => put(`/workspace/records/settings/${section}`, { values });
const customer = async (name: string, headers = h) => (await post("/ar/customers", { name, customerType: "CREDIT", creditLimit: 1e9 }, headers)).body.data.id as string;
const report = async (slug: string) => (await get(`/books/detail-reports/${slug}`)).body.data;
const errors = async () => (await post("/books/integrity/run")).body.data.errors;

let employee: string;
let consulting: string;
let incomeAccount: string;

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(orgId);
  await resetCompany(otherOrgId);
  h = await activateCompany(app, orgId, { name: "Billable Time", tin: "555444311" });
  other = await activateCompany(app, otherOrgId, { name: "Other Time", tin: "555444312" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
  incomeAccount = (await prisma.account.findFirstOrThrow({ where: { companyId, type: "INCOME", isActive: true, allowAutoPost: true } })).id;
  employee = "employeeT001";
  await put(`/team/employees/${employee}`, { firstName: "Ama", lastName: "Uwase" });
  const item = await post("/inventory/items", { name: "Consulting", type: "SERVICE", salesPrice: 20000, incomeAccountId: incomeAccount });
  expect(item.status, JSON.stringify(item.body)).toBe(201);
  consulting = item.body.data.id;
});

describe("Time settings change what time entry accepts", () => {
  it("refuses billable time while billable time is off, and services while the service field is off", async () => {
    const c = await customer("Settings Client");
    await settings("time-sheet", { service: true, billable: false });
    expect((await post("/team/time", { employeeId: employee, customerId: c, date: "2026-03-02", durationMinutes: 60, billable: true, hourlyRate: 1000 })).body.error).toMatch(/Turn on billable time/);
    await settings("time-sheet", { service: false, billable: true });
    expect((await post("/team/time", { employeeId: employee, itemId: consulting, date: "2026-03-02", durationMinutes: 60 })).body.error).toMatch(/Turn on the service field/);
    await settings("time-sheet", { service: true, billable: true });
    expect((await post("/team/time", { employeeId: employee, itemId: consulting, date: "2026-03-02", durationMinutes: 60 })).status).toBe(201);
  });

  it("keeps a weekly timesheet inside one work week that starts on the configured day", async () => {
    await settings("time-general", { firstDay: "Monday" });
    // 2026-03-01 is a Sunday.
    expect((await post("/team/time/weekly", { employeeId: employee, weekStart: "2026-03-01", rows: [{ days: [{ date: "2026-03-02", durationMinutes: 60 }] }] })).body.error).toMatch(/Weeks start on Monday/);
    expect((await post("/team/time/weekly", { employeeId: employee, rows: [{ days: [{ date: "2026-03-08", durationMinutes: 60 }, { date: "2026-03-09", durationMinutes: 60 }] }] })).body.error).toMatch(/outside the week of 2026-03-02/);
    const ok = await post("/team/time/weekly", { employeeId: employee, weekStart: "2026-03-02", rows: [{ days: [{ date: "2026-03-02", durationMinutes: 60 }, { date: "2026-03-08", durationMinutes: 30 }] }] });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ entries: 2, weekStart: "2026-03-02" });
    await settings("time-general", { firstDay: "Sunday" });
    expect((await post("/team/time/weekly", { employeeId: employee, rows: [{ days: [{ date: "2026-03-08", durationMinutes: 60 }, { date: "2026-03-09", durationMinutes: 60 }] }] })).status).toBe(201);
  });
});

describe("Recording time", () => {
  it("works out duration from start, end and break, and records contractors by name", async () => {
    const t = await post("/team/time", { employeeId: employee, date: "2026-03-03", startTime: "09:00", endTime: "11:30", breakMinutes: 30 });
    expect(t.status).toBe(201);
    expect(t.body.data).toMatchObject({ durationMinutes: 120, startTime: "09:00", endTime: "11:30", breakMinutes: 30 });
    expect((await post("/team/time", { employeeId: employee, date: "2026-03-03", startTime: "11:00", endTime: "10:00" })).body.error).toMatch(/after the start/);
    const contractor = (await post("/ap/suppliers", { name: "Freelance Kigali", creditPeriodDays: 0 })).body.data.id;
    const byContractor = await post("/team/time", { supplierId: contractor, date: "2026-03-03", durationMinutes: 45 });
    expect(byContractor.body.data).toMatchObject({ personName: "Freelance Kigali", supplierId: contractor, employeeId: null });
    expect((await post("/team/time", { employeeId: employee, supplierId: contractor, date: "2026-03-03", durationMinutes: 45 })).body.error).toMatch(/not both/);
  });

  it("charges the typed rate, else the customer's rate for the service, else the service's price", async () => {
    const a = await customer("Rate Client A");
    const b = await customer("Rate Client B");
    expect((await put("/time-billing/rates", { customerId: a, itemId: consulting, hourlyRate: 25000 })).status).toBe(200);
    const rateFor = async (c: string, extra = {}) => (await post("/team/time", { employeeId: employee, customerId: c, itemId: consulting, billable: true, date: "2026-03-04", durationMinutes: 60, ...extra })).body.data.hourlyRate;
    expect(Number(await rateFor(a))).toBe(25000);
    expect(Number(await rateFor(b))).toBe(20000);
    expect(Number(await rateFor(b, { hourlyRate: 18000 }))).toBe(18000);
    expect((await post("/team/time", { employeeId: employee, billable: true, hourlyRate: 1000, date: "2026-03-04", durationMinutes: 60 })).body.error).toMatch(/Choose the customer/);
    expect((await post("/team/time", { employeeId: employee, customerId: b, billable: true, date: "2026-03-04", durationMinutes: 60 })).body.error).toMatch(/Enter an hourly rate/);
    expect((await get(`/time-billing/rates?customerId=${a}`)).body.data).toEqual([expect.objectContaining({ service: "Consulting", hourlyRate: 25000, standardRate: 20000 })]);
  });

  it("takes the customer from the project and refuses a project of another customer", async () => {
    const owner = await customer("Project Owner");
    const stranger = await customer("Stranger");
    expect((await put("/projects/projectT001", { name: "Website", customerId: owner })).status).toBe(200);
    const t = await post("/team/time", { employeeId: employee, projectId: "projectT001", date: "2026-03-05", durationMinutes: 60 });
    expect(t.body.data).toMatchObject({ customerId: owner, projectId: "projectT001" });
    expect((await post("/team/time", { employeeId: employee, projectId: "projectT001", customerId: stranger, date: "2026-03-05", durationMinutes: 60 })).body.error).toMatch(/another customer/);
  });

  it("posts nothing to the ledger", async () => {
    const before = await prisma.journal.count({ where: { companyId } });
    const c = await customer("No Ledger Client");
    await post("/team/time", { employeeId: employee, customerId: c, itemId: consulting, billable: true, date: "2026-03-06", durationMinutes: 90 });
    expect(await prisma.journal.count({ where: { companyId } })).toBe(before);
  });
});

describe("Billing time on invoices", () => {
  it("invoices unbilled time once, frees it when the line is taken off or the invoice voided, and keeps the books in balance", async () => {
    const c = await customer("Billing Client");
    const otherCustomer = await customer("Billing Client Two");
    const first = (await post("/team/time", { employeeId: employee, customerId: c, itemId: consulting, billable: true, date: "2026-03-09", durationMinutes: 90, notes: "Kick-off" })).body.data;
    const second = (await post("/team/time", { employeeId: employee, customerId: c, itemId: consulting, billable: true, hourlyRate: 30000, date: "2026-03-10", durationMinutes: 80 })).body.data;
    await post("/team/time", { employeeId: employee, customerId: c, date: "2026-03-10", durationMinutes: 60 });

    const unbilled = (await get(`/time-billing/customers/${c}/unbilled`)).body.data;
    expect(unbilled.map((u: { timeActivityId: string }) => u.timeActivityId)).toEqual([first.id, second.id]);
    expect(unbilled[0]).toMatchObject({ hours: 1.5, hourlyRate: 20000, amount: 30000, itemId: consulting });
    expect(unbilled[1]).toMatchObject({ hours: 1.3333, hourlyRate: 30000, amount: 40000 });
    expect(unbilled[0].description).toContain("Ama Uwase, 2026-03-09 (1:30)");

    const lineFor = (u: { timeActivityId: string; hours: number; amount: number; description: string }) => ({ description: u.description, quantity: u.hours, unitPrice: Math.round((u.amount / u.hours) * 10000) / 10000, itemId: consulting, accountId: incomeAccount, timeActivityId: u.timeActivityId });
    const invoice = (customerId: string, lines = unbilled.map(lineFor)) => post("/ar/invoices", { customerId, invoiceDate: "2026-03-15", lines });

    expect((await invoice(otherCustomer)).body.error).toMatch(/another customer/);
    expect((await post("/ar/invoices", { customerId: c, invoiceDate: "2026-03-15", lines: [lineFor(unbilled[0]), lineFor(unbilled[0])] })).body.error).toMatch(/twice/);
    const inv = await invoice(c);
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    expect(Number(inv.body.data.net)).toBe(70000);
    const income = await prisma.journalLine.aggregate({ where: { journalId: inv.body.data.journalId, accountId: incomeAccount }, _sum: { credit: true } });
    expect(Number(income._sum.credit)).toBe(70000);

    const count = await prisma.arInvoice.count({ where: { companyId } });
    expect((await invoice(c)).body.error).toMatch(/already billed/);
    expect(await prisma.arInvoice.count({ where: { companyId } })).toBe(count);
    expect((await get(`/time-billing/customers/${c}/unbilled`)).body.data).toHaveLength(0);
    expect((await put(`/team/time/${first.id}`, { employeeId: employee, date: "2026-03-09", durationMinutes: 30 })).body.error).toMatch(/billed on invoice/);
    expect((await del(`/team/time/${first.id}`)).body.error).toMatch(/billed on invoice/);
    const billed = (await get(`/team/time?status=billed&customerId=${c}`)).body.data;
    expect(billed.map((t: { invoiceNumber: string }) => t.invoiceNumber)).toEqual([inv.body.data.invoiceNumber, inv.body.data.invoiceNumber]);

    // Correcting the invoice without the second entry gives that time back.
    const detail = (await get(`/ar/invoices/${inv.body.data.id}`)).body.data;
    expect(detail.lines.map((l: { timeActivityId: string }) => l.timeActivityId)).toEqual([first.id, second.id]);
    const edited = await put(`/ar/invoices/${inv.body.data.id}`, { invoiceDate: "2026-03-15", updatedAt: detail.updatedAt, lines: [lineFor(unbilled[0])] });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect((await get(`/time-billing/customers/${c}/unbilled`)).body.data.map((u: { timeActivityId: string }) => u.timeActivityId)).toEqual([second.id]);

    expect((await post(`/ar/invoices/${inv.body.data.id}/void`, { reason: "Redo" })).status).toBe(200);
    expect((await get(`/time-billing/customers/${c}/unbilled`)).body.data).toHaveLength(2);
    expect((await invoice(c)).status).toBe(201);
    expect(await errors()).toBe(0);
  });

  it("only lets the person who entered time or a team manager change it", async () => {
    const mine = (await post("/team/time", { employeeId: employee, date: "2026-03-11", durationMinutes: 60 })).body.data;
    const manager = authHeaders(orgId, "BRANCH_MANAGER", 999);
    expect((await del(`/team/time/${mine.id}`, manager)).status).toBe(403);
    const theirs = (await post("/team/time", { employeeId: employee, date: "2026-03-11", durationMinutes: 60 }, manager)).body.data;
    expect((await put(`/team/time/${theirs.id}`, { employeeId: employee, date: "2026-03-11", durationMinutes: 90 }, manager)).body.data.durationMinutes).toBe(90);
    expect((await del(`/team/time/${theirs.id}`)).status).toBe(200);
  });

  it("keeps each company's time and customers to itself", async () => {
    const c = await customer("Isolated Client");
    const t = (await post("/team/time", { employeeId: employee, customerId: c, itemId: consulting, billable: true, date: "2026-03-12", durationMinutes: 60 })).body.data;
    expect((await get(`/time-billing/customers/${c}/unbilled`, other)).status).toBe(404);
    const theirCustomer = await customer("Their Client", other);
    expect((await post("/ar/invoices", { customerId: theirCustomer, invoiceDate: "2026-03-15", lines: [{ description: "Stolen time", quantity: 1, unitPrice: 20000, timeActivityId: t.id }] }, other)).body.error).toMatch(/already billed|another customer/);
    expect((await put(`/team/time/${t.id}`, { personName: "X", date: "2026-03-12", durationMinutes: 10 }, other)).status).toBe(404);
    expect((await get("/team/time", other)).body.data.find((r: { id: string }) => r.id === t.id)).toBeUndefined();
    expect((await post("/team/time", { employeeId: employee, date: "2026-03-12", durationMinutes: 10 }, other)).body.error).toMatch(/existing employee/);
  });
});

describe("Time reports", () => {
  it("lists unbilled and billed time apart, totals time by customer, and shows customer profit", async () => {
    const c = await customer("Report Client");
    const done = (await post("/team/time", { employeeId: employee, customerId: c, itemId: consulting, billable: true, date: "2026-04-01", durationMinutes: 120 })).body.data;
    await post("/team/time", { employeeId: employee, customerId: c, itemId: consulting, billable: true, date: "2026-04-02", durationMinutes: 60 });
    await post("/team/time", { employeeId: employee, customerId: c, date: "2026-04-02", durationMinutes: 30 });
    const inv = await post("/ar/invoices", { customerId: c, invoiceDate: "2026-04-05", lines: [{ description: "Consulting", quantity: 2, unitPrice: 20000, itemId: consulting, accountId: incomeAccount, timeActivityId: done.id }] });
    expect(inv.status).toBe(201);

    const unbilled = (await report("unbilled-time")).rows.filter((r: { customer: string }) => r.customer === "Report Client");
    expect(unbilled).toHaveLength(1);
    expect(unbilled[0]).toMatchObject({ hours: 1, amount: 20000 });
    const billed = (await report("billed-time")).rows.filter((r: { customer: string }) => r.customer === "Report Client");
    expect(billed).toEqual([expect.objectContaining({ hours: 2, amount: 40000, invoice: inv.body.data.invoiceNumber })]);
    const byCustomer = (await report("time-by-customer")).rows.find((r: { customer: string }) => r.customer === "Report Client");
    expect(byCustomer).toMatchObject({ hours: 3.5, billableHours: 3, nonBillableHours: 0.5, billed: 40000, unbilled: 20000 });
    const profit = (await report("customer-profitability")).rows.find((r: { customer: string }) => r.customer === "Report Client");
    expect(profit).toMatchObject({ income: 40000, costs: 0, profit: 40000 });
  });
});
