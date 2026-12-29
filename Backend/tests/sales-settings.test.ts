import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { sentMail } from "../src/lib/mailer";
import { customerStatementPdf, invoicePdf, statementAgeing } from "../src/modules/print/print.service";
import { dailyDigest, runFeedbackSurveys } from "../src/modules/ar/sales-settings.service";
import { runSpreads } from "../src/modules/books/spread.service";
import { pinToday } from "./clock";
import { activateCompany, resetCompany } from "./helpers";

pinToday("2026-12-28");

const app = createApp();
const orgId = 96957;
let h: Record<string, string>;
let companyId: string;
const post = (url: string, body: unknown = {}) => request(app).post(`/api/v1${url}`).set(h).send(body as object);
const put = (url: string, body: unknown) => request(app).put(`/api/v1${url}`).set(h).send(body as object);
const get = (url: string) => request(app).get(`/api/v1${url}`).set(h);
const del = (url: string) => request(app).delete(`/api/v1${url}`).set(h);
const errors = async () => (await post("/books/integrity/run")).body.data.errors;
const glNet = async (accountId: string) => {
  const s = await prisma.glEntry.aggregate({ where: { companyId, accountId }, _sum: { debit: true, credit: true } });
  return Math.round((Number(s._sum.debit ?? 0) - Number(s._sum.credit ?? 0)) * 100) / 100;
};
const settings = (section: string, values: Record<string, unknown>) => put(`/workspace/records/settings/${section}`, { values });
const customer = async (name: string) => (await post("/ar/customers", { name, customerType: "CREDIT", creditLimit: 1e9 })).body.data.id as string;
const invoice = (customerId: string, extra: Record<string, unknown> = {}, invoiceDate = "2026-03-10") =>
  post("/ar/invoices", { customerId, invoiceDate, lines: [{ description: "Goods", quantity: 1, unitPrice: 1000 }], ...extra });
const bump = (n: string) => n.replace(/(\d+)$/, (d) => String(Number(d) + 1).padStart(d.length, "0"));

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(orgId);
  h = await activateCompany(app, orgId, { name: "Sales Settings", tin: "555444957" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
});

describe("Custom transaction numbers", () => {
  it("refuses a typed invoice number until Sales settings allow it", async () => {
    const c = await customer("Numbers Off");
    const res = await invoice(c, { invoiceNumber: "SHOP-001" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/custom transaction numbers/);
    expect(await prisma.arInvoice.count({ where: { companyId, customerId: c } })).toBe(0);
  });

  it("uses the typed number once, and checks its form", async () => {
    await settings("sales-form", { manualNumbers: true });
    const c = await customer("Numbers On");
    const made = await invoice(c, { invoiceNumber: " SHOP-001 " });
    expect(made.status).toBe(201);
    expect(made.body.data.invoiceNumber).toBe("SHOP-001");
    const journal = await prisma.journal.findUniqueOrThrow({ where: { id: made.body.data.journalId } });
    expect(journal.referenceNumber).toBe("SHOP-001");

    const again = await invoice(c, { invoiceNumber: "shop-001" });
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/already used/);
    expect((await invoice(c, { invoiceNumber: "A B" })).status).toBe(400);
    expect((await invoice(c, { invoiceNumber: "X".repeat(22) })).status).toBe(400);
    expect(await prisma.arInvoice.count({ where: { companyId, customerId: c } })).toBe(1);
  });

  it("skips a sequence number someone already typed instead of failing", async () => {
    const c = await customer("Sequence");
    const auto = (await invoice(c)).body.data.invoiceNumber as string;
    const taken = bump(auto);
    expect((await invoice(c, { invoiceNumber: taken })).status).toBe(201);
    const next = await invoice(c);
    expect(next.status).toBe(201);
    expect(next.body.data.invoiceNumber).toBe(bump(taken));
    expect((await post("/books/integrity/run")).body.data.errors).toBe(0);
  });

  it("still numbers invoices itself when the box is left blank", async () => {
    const c = await customer("Blank");
    const res = await invoice(c, { invoiceNumber: "" });
    expect(res.status).toBe(201);
    expect(res.body.data.invoiceNumber).toMatch(/^INV/);
  });
});

describe("Statement ageing table", () => {
  it("adds what is owed by age, equal to the customer's balance, unless turned off", async () => {
    const c = await customer("Statement Co");
    await invoice(c, { dueDate: "2026-03-10" }, "2026-03-10");
    await invoice(c, { dueDate: "2026-05-25" }, "2026-05-25");
    await post("/ar/receipts", { customerId: c, receiptDate: "2026-05-28", amount: 400, method: "CASH" });

    const aged = await statementAgeing(companyId, c, "2026-05-31");
    const byKey = Object.fromEntries(aged.buckets.map((b) => [b.key, b.amount]));
    const balance = await prisma.arLedgerEntry.aggregate({ where: { companyId, customerId: c }, _sum: { debit: true, credit: true } });
    expect(aged.total).toBe(Number(balance._sum.debit) - Number(balance._sum.credit));
    expect(aged.total).toBe(1600);
    expect(byKey).toMatchObject({ CURRENT: -400, D1_30: 1000, D61_90: 1000 });

    const shown = (await customerStatementPdf(companyId, c, "2026-03-01", "2026-05-31")).pdf.toString("latin1");
    expect(shown).toContain("Amount due by age");
    expect(shown).toContain("61-90 days");

    await settings("sales-statements", { ageing: false });
    const hidden = (await customerStatementPdf(companyId, c, "2026-03-01", "2026-05-31")).pdf.toString("latin1");
    expect(hidden).not.toContain("Amount due by age");
  });
});

describe("Shipping and tags", () => {
  it("refuses shipping details and tags until turned on, then keeps and prints them", async () => {
    const c = await customer("Ship Co");
    expect((await invoice(c, { shipTo: "Kigali depot" })).body.error).toMatch(/Turn on shipping/);
    expect((await invoice(c, { tags: ["wholesale"] })).body.error).toMatch(/Turn on tags/);
    await settings("sales-form", { manualNumbers: true, shipping: true, invoiceTags: true });
    const made = await invoice(c, { shipTo: "Kigali depot", shipVia: "Moto courier", shipDate: "2026-03-12", tags: ["Wholesale", "wholesale", "east"] });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ shipTo: "Kigali depot", shipVia: "Moto courier", tags: ["Wholesale", "east"] });
    const pdf = (await invoicePdf(companyId, made.body.data.id)).pdf.toString("latin1");
    for (const t of ["Ship to", "Kigali depot", "Moto courier"]) expect(pdf).toContain(t);
    const listed = (await get("/ar/invoices?tag=east&pageSize=500")).body.data.rows;
    expect(listed.map((r: { id: string }) => r.id)).toEqual([made.body.data.id]);
  });
});

describe("Preferred delivery method", () => {
  it("queues new invoices to send or print, and clears them when emailed or printed", async () => {
    const c = await customer("Delivery Co", );
    await prisma.customer.update({ where: { id: c }, data: { email: "buyer@example.rw" } });
    await settings("sales-form", { delivery: "Send later" });
    const a = (await invoice(c)).body.data;
    expect(a.deliveryStatus).toBe("SEND_LATER");
    expect((await get("/ar/invoices?delivery=SEND_LATER&pageSize=500")).body.data.rows.map((r: { id: string }) => r.id)).toContain(a.id);
    expect((await post(`/ar/invoices/${a.id}/email`, {})).status).toBe(200);
    expect((await prisma.arInvoice.findUniqueOrThrow({ where: { id: a.id } })).deliveryStatus).toBe("SENT");

    await settings("sales-form", { delivery: "Print later" });
    const b = (await invoice(c)).body.data;
    expect(b.deliveryStatus).toBe("PRINT_LATER");
    expect((await get(`/ar/invoices/${b.id}/pdf`)).status).toBe(200);
    expect((await prisma.arInvoice.findUniqueOrThrow({ where: { id: b.id } })).deliveryStatus).toBe("PRINTED");
    expect((await invoice(c, { deliveryStatus: "NONE" })).body.data.deliveryStatus).toBeNull();
    await settings("sales-form", { delivery: "None" });
    expect((await invoice(c)).body.data.deliveryStatus).toBeNull();
  });
});

describe("Deposit on an invoice", () => {
  it("is refused until turned on, then posts a receipt applied to the invoice in the same step", async () => {
    const c = await customer("Deposit Co");
    const before = await prisma.arInvoice.count({ where: { companyId, customerId: c } });
    const off = await invoice(c, { deposit: { amount: 300, method: "CASH" } });
    expect(off.body.error).toMatch(/Turn on deposits/);
    expect(await prisma.arInvoice.count({ where: { companyId, customerId: c } })).toBe(before);

    await settings("sales-form", { deposit: true });
    expect((await invoice(c, { deposit: { amount: 1500, method: "CASH" } })).body.error).toMatch(/more than the invoice total/);
    expect(await prisma.arInvoice.count({ where: { companyId, customerId: c } })).toBe(before);

    const made = await invoice(c, { deposit: { amount: 300, method: "CASH" } });
    expect(made.status).toBe(201);
    const inv = (await get(`/ar/invoices/${made.body.data.id}`)).body.data;
    expect(inv.outstanding).toBe(700);
    expect(made.body.data.deposit.amount).toBe(300);
    const cust = await prisma.customer.findUniqueOrThrow({ where: { id: c } });
    expect(Number(cust.balance)).toBe(700);
    expect(await errors()).toBe(0);
  });
});

describe("Revenue recognition", () => {
  it("defers a line's revenue, recognises it month by month, and takes it back on void", async () => {
    const c = await customer("Subscriber");
    const year = { description: "Annual support", quantity: 1, unitPrice: 1200, recognitionMonths: 12, recognitionStart: "2026-01-01" };
    expect((await post("/ar/invoices", { customerId: c, invoiceDate: "2026-01-05", lines: [year] })).body.error).toMatch(/Turn on revenue recognition/);
    await settings("sales-products", { revenueRecognition: true });
    const made = await post("/ar/invoices", { customerId: c, invoiceDate: "2026-01-05", lines: [year, { description: "Setup", quantity: 1, unitPrice: 100 }] });
    expect(made.status).toBe(201);
    const deferred = await prisma.account.findFirstOrThrow({ where: { companyId, name: "Deferred income" } });
    expect(deferred.type).toBe("LIABILITY");
    expect(await glNet(deferred.id)).toBe(-1200);
    const schedule = await prisma.spreadSchedule.findFirstOrThrow({ where: { companyId, sourceDocumentId: made.body.data.id } });
    expect(schedule).toMatchObject({ kind: "DEFERRED", months: 12, debitAccountId: deferred.id });
    expect(Number(schedule.total)).toBe(1200);

    await runSpreads(companyId, new Date("2026-03-31T12:00:00Z"));
    expect(await glNet(deferred.id)).toBe(-900);
    expect(await glNet(schedule.creditAccountId)).toBeLessThan(0);
    const incomeBefore = await glNet(schedule.creditAccountId);

    expect((await put(`/ar/invoices/${made.body.data.id}`, { invoiceDate: "2026-01-05", lines: [{ description: "x", quantity: 1, unitPrice: 1 }] })).body.error).toMatch(/void it and enter it again/);
    expect((await post(`/ar/invoices/${made.body.data.id}/void`, { reason: "Cancelled" })).status).toBe(200);
    expect(await glNet(deferred.id)).toBe(0);
    // Setup (100) and the 300 already recognised both come back off income.
    expect(Math.round((await glNet(schedule.creditAccountId) - incomeBefore) * 100) / 100).toBe(400);
    expect((await prisma.spreadSchedule.findUniqueOrThrow({ where: { id: schedule.id } })).status).toBe("STOPPED");
    expect(await errors()).toBe(0);
  });
});

describe("Price rules", () => {
  it("prices an item by the most specific rule, only while rules are on", async () => {
    const c = await customer("Rule Buyer");
    const other = await customer("Plain Buyer");
    const item = (await post("/inventory/items", { name: "Consulting hour", type: "SERVICE", salesPrice: 1000 })).body.data.id as string;
    expect((await post("/sales/price-rules", { name: "Promo", itemId: item, percent: -10 })).status).toBe(409);
    await settings("sales-products", { revenueRecognition: true, priceRules: true });
    expect((await post("/sales/price-rules", { name: "Promo", itemId: item, percent: -10 })).status).toBe(201);
    expect((await post("/sales/price-rules", { name: "Again", itemId: item, percent: -5 })).status).toBe(409);
    expect((await post("/sales/price-rules", { name: "Nothing", percent: -5 })).status).toBe(400);
    const vip = (await post("/sales/price-rules", { name: "VIP", itemId: item, customerId: c, percent: -20 })).body.data.id;
    expect((await get(`/sales/price?itemId=${item}&customerId=${c}`)).body.data).toMatchObject({ basePrice: 1000, price: 800 });
    expect((await get(`/sales/price?itemId=${item}&customerId=${other}`)).body.data).toMatchObject({ price: 900 });
    expect((await del(`/sales/price-rules/${vip}`)).status).toBe(200);
    expect((await get(`/sales/price?itemId=${item}&customerId=${c}`)).body.data.price).toBe(900);
    await settings("sales-products", { revenueRecognition: true, priceRules: false });
    expect((await get(`/sales/price?itemId=${item}&customerId=${c}`)).body.data.price).toBe(1000);
  });
});

describe("Progress invoicing", () => {
  it("bills an estimate in parts, never more than is left, and gives back a voided part", async () => {
    const c = await customer("Builder");
    const est = (await post("/commercial/estimate", { customerId: c, docDate: "2026-04-01", lines: [{ description: "Walls", quantity: 10, unitPrice: 100 }, { description: "Roof", quantity: 1, unitPrice: 500 }] })).body.data;
    const [walls, roof] = (await get(`/sales/estimates/${est.id}/progress`)).body.data.map((l: { lineId: string }) => l.lineId);
    const bill = (lines: Array<{ lineId: string; percent: number }>) => post(`/sales/estimates/${est.id}/progress-invoice`, { date: "2026-04-10", lines });
    expect((await bill([{ lineId: walls, percent: 50 }])).status).toBe(409);
    await settings("sales-progress", { partial: true });
    const first = await bill([{ lineId: walls, percent: 50 }]);
    expect(first.status).toBe(201);
    expect(Number(first.body.data.invoice.net)).toBe(500);
    expect(first.body.data.complete).toBe(false);
    expect((await bill([{ lineId: walls, percent: 60 }])).body.error).toMatch(/only 50% left/);
    expect((await post(`/commercial/documents/${est.id}/convert`, { target: "INVOICE" })).status).toBe(409);

    const pdf = (await invoicePdf(companyId, first.body.data.invoice.id)).pdf.toString("latin1");
    expect(pdf).toContain("Progress on estimate");
    expect(pdf).toContain("Roof");

    expect((await post(`/ar/invoices/${first.body.data.invoice.id}/void`, { reason: "Wrong" })).status).toBe(200);
    expect((await get(`/sales/estimates/${est.id}/progress`)).body.data[0].billed).toBe(0);
    const all = await bill([{ lineId: walls, percent: 100 }, { lineId: roof, percent: 100 }]);
    expect(all.status).toBe(201);
    expect(all.body.data.complete).toBe(true);
    expect((await prisma.commercialDocument.findUniqueOrThrow({ where: { id: est.id } })).status).toBe("CONVERTED");
    expect(await errors()).toBe(0);
  });
});

describe("Online delivery", () => {
  it("emails a link instead of a PDF when asked, and the link opens only a posted invoice", async () => {
    const c = await customer("Link Co");
    await prisma.customer.update({ where: { id: c }, data: { email: "link@example.rw" } });
    const inv = (await invoice(c, { deliveryStatus: "NONE" })).body.data;
    expect((await get(`/sales/invoices/${inv.id}/link`)).status).toBe(409);
    await settings("sales-delivery", { emailFormat: "Link only" });
    const url = (await get(`/sales/invoices/${inv.id}/link`)).body.data.url as string;
    expect((await post(`/ar/invoices/${inv.id}/email`, {})).status).toBe(200);
    const mail = sentMail[sentMail.length - 1];
    expect(mail.attachments).toEqual([]);
    expect(mail.text).toContain(url);
    const path = url.slice(url.indexOf("/api/v1"));
    const open = await request(app).get(path);
    expect(open.status).toBe(200);
    expect(open.headers["content-type"]).toContain("pdf");
    expect((await request(app).get(path.replace(/\.[^.]+\.pdf$/, ".forged.pdf"))).status).toBe(404);
    await post(`/ar/invoices/${inv.id}/void`, { reason: "x" });
    expect((await request(app).get(path)).status).toBe(404);
    await settings("sales-delivery", { emailFormat: "Link and PDF" });
    const both = (await invoice(c, { deliveryStatus: "NONE" })).body.data;
    await post(`/ar/invoices/${both.id}/email`, {});
    expect(sentMail[sentMail.length - 1].attachments.length).toBe(1);
  });
});

describe("Feedback survey and daily digest", () => {
  it("asks a paying customer once per period, and sends one digest a day", async () => {
    const c = await customer("Happy Co");
    await prisma.customer.update({ where: { id: c }, data: { email: "happy@example.rw" } });
    const inv = (await invoice(c, { deliveryStatus: "NONE" })).body.data;
    await post("/ar/receipts", { customerId: c, receiptDate: "2026-03-11", amount: 1000, method: "CASH", allocations: [{ invoiceId: inv.id, amount: 1000 }] });
    expect(await runFeedbackSurveys(companyId)).toEqual({ sent: 0, failed: 0 });
    await settings("sales-feedback", { review: true, referral: true, frequency: "30 days" });
    expect(await runFeedbackSurveys(companyId)).toMatchObject({ sent: 1 });
    const survey = sentMail.find((m) => m.to === "happy@example.rw" && m.subject.startsWith("Thank you"));
    expect(survey?.text).toContain("review");
    expect(survey?.text).toContain("referral".slice(0, 0) + "Know someone");
    expect(await runFeedbackSurveys(companyId)).toMatchObject({ sent: 0 });

    expect(await dailyDigest(companyId)).toBeNull();
    await settings("sales-ai", { dailyDigest: true });
    await prisma.companyProfile.updateMany({ where: { companyId }, data: { businessEmail: "owner@example.rw" } });
    const sent = await dailyDigest(companyId, new Date("2026-03-11T06:00:00Z"));
    expect(sent).toMatchObject({ to: "owner@example.rw", day: "2026-03-10" });
    expect(sentMail[sentMail.length - 1].text).toContain("Invoiced:");
    expect(await dailyDigest(companyId, new Date("2026-03-11T18:00:00Z"))).toBeNull();
  });
});
