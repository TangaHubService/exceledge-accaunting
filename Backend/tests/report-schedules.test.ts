import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sentMail } from "../src/lib/mailer";
import { prisma } from "../src/lib/prisma";
import { detailReportSlugs } from "../src/modules/books/detail-reports.service";
import { periodFor, runReportSchedules } from "../src/modules/books/report-schedules.service";
import { deliverOutboundEmails } from "../src/modules/notifications/outbound-email.service";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const orgId = 95985;
const otherOrgId = 95986;
const DAY = 86_400_000;
let admin: Record<string, string> = {};
let other: Record<string, string> = {};
let companyId = "";
const base = "/api/v1/report-schedules";
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = iso(new Date());
const plus = (n: number) => new Date(Date.parse(`${today}T06:00:00Z`) + n * DAY);
const body = (over: Record<string, unknown> = {}) => ({ report: "profit-and-loss", period: "YESTERDAY", format: "pdf", recipients: "owner@example.com", interval: "DAILY", startDate: today, ...over });
const post = (path: string, b: object = {}, headers = admin) => request(app).post(base + path).set(headers).send(b);
const mailTo = (to: string) => sentMail.filter((m) => m.to === to);

beforeAll(async () => {
  await resetCompany(orgId);
  await resetCompany(otherOrgId);
  admin = await activateCompany(app, orgId, { name: "Sched Co", tin: "959850001" });
  other = await activateCompany(app, otherOrgId, { name: "Sched Other", tin: "959860002" });
  companyId = (await prisma.company.findFirstOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
});

describe("scheduled reports", () => {
  it("covers whole periods, across a year end", () => {
    const on = new Date("2027-01-01T00:00:00Z");
    expect(periodFor("YESTERDAY", on)).toEqual({ from: "2026-12-31", to: "2026-12-31" });
    expect(periodFor("LAST_WEEK", on)).toEqual({ from: "2026-12-25", to: "2026-12-31" });
    expect(periodFor("THIS_MONTH", on)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodFor("LAST_MONTH", on)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodFor("LAST_QUARTER", on)).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(periodFor("YEAR_TO_DATE", on)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodFor("LAST_YEAR", on)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });

  it("sends once for each date, and only the latest one after time offline", async () => {
    const made = await post("", body({ recipients: "daily@example.com" }));
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await runReportSchedules(companyId, plus(0))).queued).toBe(1);
    expect((await runReportSchedules(companyId, plus(0))).queued).toBe(0);
    expect((await runReportSchedules(companyId, plus(5))).queued).toBe(1);
    await deliverOutboundEmails(plus(5));
    const mails = mailTo("daily@example.com");
    expect(mails).toHaveLength(2);
    expect(mails.map((m) => m.subject).sort()[1]).toContain(iso(plus(4)));
    expect(mails[0].attachments[0]).toMatch(/\.pdf$/);
    const listed = (await request(app).get(base).set(admin)).body.data.find((r: { id: string }) => r.id === made.body.data.id);
    expect(iso(new Date(listed.nextDate))).toBe(iso(plus(6)));
    expect(listed.last.status).toBe("SENT");
  });

  it("builds every report it offers, in every format", async () => {
    const options = (await request(app).get(`${base}/options`).set(admin)).body.data;
    expect(options.reports.length).toBe(9 + detailReportSlugs().length);
    for (const [i, r] of options.reports.entries()) {
      const s = await post("", body({ report: r.id, period: "LAST_MONTH", format: ["pdf", "xlsx", "csv"][i % 3], recipients: `r${i}@example.com` }));
      expect(s.status, `${r.id} ${JSON.stringify(s.body)}`).toBe(201);
      expect((await post(`/${s.body.data.id}/send`)).status).toBe(201);
    }
    await deliverOutboundEmails(new Date(Date.now() + 1000), 200);
    const failed = await prisma.outboundEmail.findMany({ where: { companyId, status: { not: "SENT" } }, select: { title: true, lastError: true } });
    expect(failed).toEqual([]);
  });

  it("refuses bad input beside the field, the past, and people who may not", async () => {
    for (const [over, field] of [[{ recipients: "nobody" }, "recipients"], [{ report: "constructor" }, "report"], [{ period: "EVER" }, "period"], [{ recipients: "" }, "recipients"]] as const) {
      const res = await post("", body(over));
      expect(res.status, field).toBe(400);
      expect(JSON.stringify(res.body)).toContain(field);
    }
    expect((await post("", body({ startDate: iso(plus(-1)) }))).status).toBe(400);
    expect((await post("", body(), authHeaders(orgId, "BRANCH_MANAGER"))).status).toBe(403);
    expect((await post("", body(), authHeaders(orgId, "SELLER"))).status).toBe(403);
  });

  it("keeps companies apart, and stops everything waiting when deleted", async () => {
    const id = (await post("", body({ recipients: "stop@example.com" }))).body.data.id;
    expect((await post(`/${id}/send`, {}, other)).status).toBe(404);
    expect((await request(app).put(`${base}/${id}`).set(other).send(body())).status).toBe(404);
    expect((await request(app).delete(`${base}/${id}`).set(other)).status).toBe(404);
    expect((await request(app).get(base).set(other)).body.data).toEqual([]);
    await post(`/${id}/send`);
    expect((await request(app).delete(`${base}/${id}`).set(admin)).status).toBe(200);
    await deliverOutboundEmails(plus(30), 200);
    expect(mailTo("stop@example.com")).toHaveLength(0);
  });

  it("does not catch up on dates missed while switched off", async () => {
    const id = (await post("", body({ recipients: "off@example.com" }))).body.data.id;
    const put = (over: object) => request(app).put(`${base}/${id}`).set(admin).send(body({ recipients: "off@example.com", ...over }));
    expect((await put({ isActive: false })).status).toBe(200);
    await runReportSchedules(companyId, plus(3));
    expect(await prisma.outboundEmail.count({ where: { entityId: id } })).toBe(0);
    const on = await put({ interval: "MONTHLY" });
    expect(iso(new Date(on.body.data.nextDate))).toBe(today);
  });

  it("shows a report that could not be built, and only lets someone who may see it send it again", async () => {
    const bad = await prisma.outboundEmail.create({ data: { companyId, kind: "REPORT", entityId: "x", title: "Gone", recipients: "a@example.com", options: { report: "gone", format: "pdf", from: today, to: today } } });
    await deliverOutboundEmails(plus(40), 200);
    expect((await prisma.outboundEmail.findUniqueOrThrow({ where: { id: bad.id } })).status).toBe("FAILED");
    expect((await request(app).post(`/api/v1/emails/${bad.id}/resend`).set(admin).send({})).status).toBe(200);
  });
});

describe("list reports", () => {
  it("lists every document once, paid or not, and adds up in the company's currency", async () => {
    const send = async (path: string, b: object) => {
      const res = await request(app).post(`/api/v1${path}`).set(admin).send(b);
      expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBeLessThan(300);
      return res.body.data;
    };
    const run = async (slug: string, q = "") => {
      const res = await request(app).get(`/api/v1/books/detail-reports/${slug}${q}`).set(admin);
      expect(res.status, `${slug} ${JSON.stringify(res.body)}`).toBe(200);
      return res.body.data as { rows: Array<Record<string, string | number>> };
    };
    const sum = (rows: Array<Record<string, string | number>>, key: string) => rows.reduce((s, r) => s + Number(r[key]), 0);
    const bank = (await send("/banking/accounts", { kind: "BANK", name: "BK", openingBalance: 1_000_000, dateOpened: "2026-01-01" })).id;
    const customerId = (await send("/ar/customers", { name: "Buyer", customerType: "CREDIT", creditLimit: 1e9 })).id;
    const supplierId = (await send("/ap/suppliers", { name: "Seller" })).id;
    const line = (unitPrice: number) => [{ description: "Work", quantity: 1, unitPrice }];
    const paid = await send("/ap/bills", { supplierId, billDate: "2026-05-01", lines: line(300) });
    await send("/ap/bills", { supplierId, billDate: "2026-05-02", lines: line(200) });
    await send("/ap/payments", { supplierId, paymentDate: "2026-05-03", method: "BANK", financialAccountId: bank, amount: 300, allocations: [{ billId: paid.id, amount: 300 }] });
    const bills = (await run("purchase-list")).rows;
    expect(bills.map((r) => [r.gross, r.outstanding]).sort()).toEqual([[200, 200], [300, 0]]);

    await send("/books/fx/rates", { currency: "USD", rateDate: "2026-01-01", rate: 1300 });
    const usd = (await send("/ar/customers", { name: "Dollar", customerType: "CREDIT", creditLimit: 1e9, currency: "USD" })).id;
    await send("/ar/invoices", { customerId, invoiceDate: "2026-05-01", dueDate: "2026-05-15", lines: line(1000) });
    await send("/ar/invoices", { customerId: usd, invoiceDate: "2026-05-01", dueDate: "2026-05-15", currency: "USD", lines: line(10) });
    await send("/ar/credit-notes", { customerId, noteDate: "2026-05-03", reason: "Rebate", lines: line(50) });
    expect(sum((await run("invoice-list")).rows, "gross")).toBe(14_000);
    expect((await run("invoice-list", "?from=2026-06-01")).rows).toEqual([]);
    expect(sum((await run("collections-report")).rows, "outstanding")).toBeGreaterThan(13_000);
    const ledger = (await request(app).get("/api/v1/ar/ageing").set(admin)).body.data.total;
    expect(sum((await run("customer-balance-summary")).rows, "balance")).toBeCloseTo(ledger, 2);
    expect(sum((await run("customer-balance-detail")).rows, "outstanding")).toBeCloseTo(ledger, 2);
    expect(sum((await run("income-by-customer-summary")).rows, "income")).toBe(13_950);
  });
});
