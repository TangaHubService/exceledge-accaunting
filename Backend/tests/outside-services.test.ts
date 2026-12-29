import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { hasCapability } from "@exceledge/accounting-domain";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { sentMail } from "../src/lib/mailer";
import { prisma } from "../src/lib/prisma";
import { applyOutcome, followUpPayments } from "../src/modules/payments/online-payments.service";
import { checkReading } from "../src/modules/expense/receipt-reading.service";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const orgId = 95991;
const otherOrgId = 95992;
let admin: Record<string, string> = {};
let other: Record<string, string> = {};
let companyId = "";
let customerId = "";
let bankId = "";
let server: Server;
const SIGNING = "test-signing-key";
/** What the stand-in Paypack and AI services do next, and what they were sent. */
const pay = { mode: "ok" as "ok" | "refuse" | "hang", next: 1, lookup: [] as object[], requests: [] as Array<{ amount: number; number: string }> };
const ai = { replies: [] as object[], requests: [] as Array<Record<string, any>>, headers: {} as Record<string, unknown> };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = iso(new Date());
const link = async (id: string) => (await request(app).get(`/api/v1/online-payments/invoices/${id}/link`).set(admin)).body.data.url as string | null;
const tokenOf = async (id: string) => (await link(id))!.split("/pay/")[1];
const start = (token: string, body: object) => request(app).post(`/api/v1/public/pay/${token}`).send(body);
async function invoice(net: number) {
  const r = await request(app).post("/api/v1/ar/invoices").set(admin).send({ customerId, invoiceDate: today, lines: [{ description: "Work", quantity: 1, unitPrice: net, taxAmount: 0 }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as { id: string; invoiceNumber: string };
}
const open = async (id: string) => {
  const i = await prisma.arInvoice.findUniqueOrThrow({ where: { id } });
  return Number(i.gross) - Number(i.amountPaid) - Number(i.amountCredited);
};
let webhookPath = "";
const event = (data: object) => JSON.stringify({ event_id: "e", kind: "transaction:processed", data: { kind: "CASHIN", fee: 23, status: "successful", ...data } });
const tell = (body: string, signature = createHmac("sha256", SIGNING).update(body).digest("base64")) => request(app).post(webhookPath).set("Content-Type", "application/json").set("X-Paypack-Signature", signature).send(body);
const payment = (reference: string) => prisma.onlinePayment.findFirstOrThrow({ where: { reference } });
const settings = (values: object, headers = admin) => request(app).put("/api/v1/workspace/records/settings/ai").set(headers).send({ id: "ai", values });

beforeAll(async () => {
  server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c) => parts.push(c));
    req.on("end", () => {
      const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {};
      const send = (status: number, value: object) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
      if (req.url === "/v1/messages") {
        ai.requests.push(body);
        ai.headers = req.headers;
        const next = ai.replies.shift();
        return next ? send(200, { usage: { input_tokens: 10, output_tokens: 5 }, ...next }) : send(400, { error: { message: "unexpected" } });
      }
      if (req.url === "/auth/agents/authorize") return body.client_secret === "wrong-secret" ? send(401, { message: "bad" }) : send(200, { access: "t" });
      if (req.url === "/transactions/cashin") {
        pay.requests.push(body);
        if (pay.mode === "refuse") return send(400, { message: "invalid number" });
        if (pay.mode === "hang") return send(504, {});
        return send(200, { ref: `ref-${pay.next++}`, status: "pending" });
      }
      return send(200, { transactions: pay.lookup });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(env, { paypackUrl: url, anthropicUrl: url, anthropicApiKey: "", fieldEncryptionKey: "", aiDailyLimit: 100 });
  await resetCompany(orgId);
  await resetCompany(otherOrgId);
  admin = await activateCompany(app, orgId, { name: "Pay Co", tin: "959910001" });
  other = await activateCompany(app, otherOrgId, { name: "Pay Other", tin: "959920002" });
  companyId = (await prisma.company.findFirstOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
  customerId = (await request(app).post("/api/v1/ar/customers").set(admin).send({ name: "Keza", email: "keza@example.com" })).body.data.id;
  const accounts = (await request(app).get("/api/v1/coa").set(admin)).body.data;
  const gl = (accounts.accounts ?? accounts).find((a: { code: string }) => a.code === "1130");
  const made = await request(app).post("/api/v1/banking/accounts").set(admin).send({ kind: "MOBILE_MONEY", name: "MoMo", glAccountId: gl.id, dateOpened: "2026-01-01", currency: "RWF" });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  bankId = made.body.data.id;
});
afterAll(() => {
  Object.assign(env, { fieldEncryptionKey: "", anthropicApiKey: "" });
  return new Promise((r) => server.close(r));
});
beforeEach(() => {
  pay.mode = "ok";
  pay.lookup = [];
  ai.replies = [];
  ai.requests = [];
});

describe("mobile money", () => {
  const keys = () => ({ clientId: "client-1234", clientSecret: "secret-5678", webhookSecret: SIGNING, financialAccountId: bankId });
  const connect = (body: object, headers = admin) => request(app).put("/api/v1/online-payments/connection").set(headers).send(body);

  it("connects only with working keys, and stores them encrypted", async () => {
    expect((await connect(keys())).status).toBe(409);
    env.fieldEncryptionKey = Buffer.alloc(32, 7).toString("base64");
    const inv = await invoice(1000);
    expect(await link(inv.id)).toBeNull();
    const wrong = await connect({ ...keys(), clientSecret: "wrong-secret" });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/^clientSecret: /);
    expect((await connect(keys(), authHeaders(orgId, "BRANCH_MANAGER", 7))).status).toBe(403);
    expect((await connect(keys(), other)).status).toBe(400);
    const ok = await connect(keys());
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(JSON.stringify(ok.body)).not.toContain("secret-5678");
    webhookPath = new URL(ok.body.data.webhookUrl).pathname;
    const row = await prisma.paymentConnection.findFirstOrThrow({ where: { companyId } });
    expect([row.clientId, row.clientSecret, row.webhookSecret].every((v) => v.startsWith("enc:v1:"))).toBe(true);
    const audit = await prisma.auditEvent.findMany({ where: { companyId, entityType: "PaymentConnection" } });
    expect(JSON.stringify(audit)).not.toContain("5678");
  });

  it("records one receipt however often the provider says it was paid", async () => {
    const inv = await invoice(5000);
    const token = await tokenOf(inv.id);
    const shown = await request(app).get(`/api/v1/public/pay/${token}`);
    expect(shown.body.data).toMatchObject({ business: "Pay Co", invoiceNumber: inv.invoiceNumber, balance: 5000, payable: 5000 });
    expect(JSON.stringify(shown.body)).not.toContain("Keza");
    // A double click asks the phone once.
    const before = pay.requests.length;
    const both = await Promise.all([start(token, { phone: "+250 788 123 456", amount: 5000 }), start(token, { phone: "0788123456", amount: 5000 })]);
    expect(both.map((r) => r.status)).toEqual([201, 201]);
    expect(pay.requests.length - before).toBe(1);
    expect(pay.requests.at(-1)).toEqual({ amount: 5000, number: "0788123456" });
    expect(both[0].body.data).toMatchObject({ phone: "078*****56", state: "WAITING" });
    expect((await start(token, { phone: "0722000111", amount: 5000 })).status).toBe(409);
    const ref = (await prisma.onlinePayment.findFirstOrThrow({ where: { invoiceId: inv.id } })).reference!;
    const body = event({ ref, amount: 5000, client: "0788123456" });
    expect((await tell(body, "forged")).status).toBe(401);
    expect(await open(inv.id)).toBe(5000);
    const told = await Promise.all([tell(body), tell(body), tell(body)]);
    expect(told.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await open(inv.id)).toBe(0);
    expect(await prisma.arReceipt.count({ where: { companyId, reference: ref } })).toBe(1);
    const receipt = await prisma.arReceipt.findFirstOrThrow({ where: { companyId, reference: ref } });
    expect(receipt).toMatchObject({ method: "MOBILE_MONEY", financialAccountId: bankId });
    const entries = await prisma.glEntry.findMany({ where: { journalId: receipt.journalId! }, include: { account: true } });
    expect(entries.map((e) => [e.account.code, Number(e.debit), Number(e.credit)]).sort()).toEqual([["1130", 5000, 0], ["1200", 0, 5000]]);
    const seen = await request(app).get(`/api/v1/public/pay/${token}/${both[0].body.data.id}`);
    expect(seen.body.data.state).toBe("PAID");
    expect((await start(token, { phone: "0788123456", amount: 100 })).status).toBe(409);
  });

  it("refuses wrong numbers, amounts and links", async () => {
    const inv = await invoice(2000);
    const token = await tokenOf(inv.id);
    expect((await start(token, { phone: "0711123456", amount: 2000 })).body.error).toMatch(/^phone: /);
    expect((await start(token, { phone: "0788123456", amount: 50 })).body.error).toMatch(/^amount: /);
    expect((await start(token, { phone: "0788123456", amount: 2001 })).status).toBe(409);
    expect((await request(app).get(`/api/v1/public/pay/${token.slice(0, -1)}x`)).status).toBe(404);
    // A link to see an invoice isn't a link to pay it, nor the other way round.
    expect((await request(app).get(`/api/v1/public/invoices/${token}.pdf`)).status).toBe(404);
    pay.mode = "refuse";
    expect((await start(token, { phone: "0788123456", amount: 2000 })).status).toBe(502);
    pay.mode = "ok";
    expect((await start(token, { phone: "0788123456", amount: 2000 })).status).toBe(201);
  });

  it("keeps a confirmed payment that can't post, and posts it later", async () => {
    const inv = await invoice(3000);
    expect((await start(await tokenOf(inv.id), { phone: "0788000001", amount: 3000 })).status).toBe(201);
    const { reference } = await prisma.onlinePayment.findFirstOrThrow({ where: { invoiceId: inv.id } });
    await prisma.customer.update({ where: { id: customerId }, data: { status: "INACTIVE" } });
    expect((await tell(event({ ref: reference, amount: 3000, client: "0788000001" }))).status).toBe(200);
    const stuck = await payment(reference!);
    expect(stuck.status).toBe("PAID");
    expect(stuck.lastError).toBeTruthy();
    expect(await prisma.notification.count({ where: { companyId, entityId: stuck.id } })).toBe(1);
    expect((await request(app).post(`/api/v1/online-payments/${stuck.id}/record`).set(other).send({})).status).toBe(404);
    await prisma.customer.update({ where: { id: customerId }, data: { status: "ACTIVE" } });
    await followUpPayments(new Date(Date.now() + 3_600_000));
    expect((await payment(reference!)).status).toBe("RECORDED");
    expect(await open(inv.id)).toBe(0);
    expect((await request(app).post(`/api/v1/online-payments/${stuck.id}/record`).set(admin).send({})).status).toBe(409);
  });

  it("keeps extra money as customer credit when the invoice was paid another way first", async () => {
    const inv = await invoice(4000);
    await start(await tokenOf(inv.id), { phone: "0788000002", amount: 4000 });
    const { reference } = await prisma.onlinePayment.findFirstOrThrow({ where: { invoiceId: inv.id } });
    await request(app).post("/api/v1/ar/receipts").set(admin).send({ customerId, receiptDate: today, method: "CASH", amount: 3000, allocations: [{ invoiceId: inv.id, amount: 3000 }] });
    await tell(event({ ref: reference, amount: 4000, client: "0788000002" }));
    const receipt = await prisma.arReceipt.findFirstOrThrow({ where: { companyId, reference } });
    expect(Number(receipt.unallocated)).toBe(3000);
    expect(await open(inv.id)).toBe(0);
  });

  it("finds a payment whose notification or first answer was lost", async () => {
    const lost = await invoice(6000);
    await start(await tokenOf(lost.id), { phone: "0788000003", amount: 6000 });
    const row = await prisma.onlinePayment.findFirstOrThrow({ where: { invoiceId: lost.id } });
    pay.lookup = [{ event_kind: "transaction:created", data: { ref: row.reference, kind: "CASHIN", amount: 6000, status: "pending" } }, { event_kind: "transaction:processed", data: { ref: row.reference, kind: "CASHIN", amount: 6000, status: "successful", client: "0788000003" } }];
    expect((await request(app).post(`/api/v1/online-payments/${row.id}/check`).set(admin).send({})).body.data.status).toBe("RECORDED");

    pay.mode = "hang";
    const unsure = await invoice(7000);
    const answer = await start(await tokenOf(unsure.id), { phone: "0788000004", amount: 7000 });
    expect(answer.body.data.state).toBe("WAITING");
    await tell(event({ ref: "late-1", amount: 7000, client: "0788000004" }));
    expect((await payment("late-1")).status).toBe("RECORDED");
    expect(await open(unsure.id)).toBe(0);
  });

  it("shows money without a request until someone chooses its invoice", async () => {
    await tell(event({ ref: "stray-1", amount: 1500, client: "0788999999" }));
    const stray = await payment("stray-1");
    expect(stray.status).toBe("UNMATCHED");
    const inv = await invoice(1500);
    const assigned = await request(app).post(`/api/v1/online-payments/${stray.id}/assign`).set(admin).send({ invoiceId: inv.id });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(await open(inv.id)).toBe(0);
    const list = (await request(app).get("/api/v1/online-payments?status=RECORDED").set(admin)).body.data;
    expect(list.rows.find((r: { reference: string }) => r.reference === "stray-1")).toMatchObject({ invoiceNumber: inv.invoiceNumber, customerName: "Keza" });
    expect((await request(app).get("/api/v1/online-payments").set(other)).body.data.total).toBe(0);
    const otherId = (await prisma.company.findFirstOrThrow({ where: { externalErpOrganizationId: String(otherOrgId) } })).id;
    await expect(applyOutcome(otherId, { reference: "stray-1", status: "successful", amount: 1500, fee: null, phone: "" })).rejects.toThrow(/another account/);
  });

  it("gives up only after a day, and still accepts a late payment", async () => {
    const inv = await invoice(8000);
    await start(await tokenOf(inv.id), { phone: "0788000005", amount: 8000 });
    const row = await prisma.onlinePayment.findFirstOrThrow({ where: { invoiceId: inv.id } });
    await followUpPayments(new Date(Date.now() + 2 * 3_600_000));
    expect((await payment(row.reference!)).status).toBe("PENDING");
    await followUpPayments(new Date(Date.now() + 26 * 3_600_000));
    expect((await payment(row.reference!)).status).toBe("EXPIRED");
    await tell(event({ ref: row.reference, amount: 8000, client: "0788000005" }));
    expect((await payment(row.reference!)).status).toBe("RECORDED");
  });

  it("puts the pay link in the invoice email", async () => {
    const inv = await invoice(900);
    await request(app).post(`/api/v1/ar/invoices/${inv.id}/email`).set(admin).send({});
    expect(sentMail.at(-1)!.text).toContain("/pay/");
  });
});

describe("receipt reading", () => {
  const good = { isReceipt: true, sellerName: "Simba", sellerTin: "101 234 567", date: today, currency: "RWF", total: 11800, vat: 1800, description: "Paper", categoryId: null as string | null };
  const said = (value: object, stop_reason = "end_turn") => ({ stop_reason, content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text: JSON.stringify(value) }] });
  let receiptId = "";
  const read = (headers = admin) => request(app).post(`/api/v1/expenses/inbox/${receiptId}/read`).set(headers).send({});

  it("is off until the server has a service and the company turns it on", async () => {
    receiptId = (await request(app).post("/api/v1/expenses/inbox").set(admin).send({ note: "r" })).body.data.id;
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const up = await request(app).post("/api/v1/books/documents/upload").set(admin).field("entityType", "ReceiptInbox").field("entityId", receiptId).attach("file", png, { filename: "r.png", contentType: "image/png" });
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect((await read()).body.error).toMatch(/Not available yet/);
    env.anthropicApiKey = "test-key";
    expect((await read()).body.error).toMatch(/Turn on receipt reading/);
    expect((await settings({ receiptReading: true, assistant: false })).status).toBe(200);
    expect(ai.requests).toHaveLength(0);
  });

  it("fills the form and creates nothing", async () => {
    const category = (await prisma.expenseCategory.findFirst({ where: { companyId } })) ?? (await prisma.expenseCategory.create({ data: { companyId, code: "OFF", name: "Office", glAccountId: (await prisma.account.findFirstOrThrow({ where: { companyId, type: "EXPENSE" } })).id } }));
    ai.replies = [said({ ...good, categoryId: category.id })];
    const before = await prisma.expense.count({ where: { companyId } });
    const r = await read();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data).toMatchObject({ payeeName: "Simba", sellerTin: "101234567", expenseDate: today, net: 10000, tax: 1800, categoryId: category.id });
    expect(await prisma.expense.count({ where: { companyId } })).toBe(before);
    expect(ai.headers["x-api-key"]).toBe("test-key");
    expect(ai.headers["anthropic-version"]).toBe("2026-10-21");
    expect(ai.requests[0].model).toBe("claude-opus-5-6");
    expect(ai.requests[0].messages[0].content[0].source.media_type).toBe("image/png");
    expect(await prisma.aiRequest.findFirst({ where: { companyId }, orderBy: { createdAt: "desc" } })).toMatchObject({ kind: "RECEIPT", status: "DONE", inputTokens: 10, outputTokens: 5 });
  });

  it("says so when a file can't be read, and keeps to the company and the daily limit", async () => {
    for (const reply of [said({ ...good, isReceipt: false }), said({ total: "lots" }), said(good, "max_tokens"), said({}, "schema_enforcement_failed")]) {
      ai.replies = [reply];
      const r = await read();
      expect(r.status, JSON.stringify(r.body)).toBe(422);
    }
    await settings({ receiptReading: true, assistant: true }, other);
    expect((await read(other)).status).toBe(404);
    expect((await read(authHeaders(orgId, "SELLER", 8))).status).toBe(403);
    env.aiDailyLimit = 1;
    expect((await read()).status).toBe(429);
    env.aiDailyLimit = 100;
  });

  it("leaves out figures that don't add up", () => {
    expect(checkReading({ ...good, vat: 20000 }, [])).toMatchObject({ net: 11800, tax: null });
    expect(checkReading({ ...good, currency: "USD" }, [])).toMatchObject({ net: null, total: null });
    expect(checkReading({ ...good, date: "2026-02-30" }, []).expenseDate).toBeNull();
    expect(checkReading({ ...good, date: "2999-01-01" }, []).expenseDate).toBeNull();
    expect(checkReading({ ...good, categoryId: "made-up" }, []).categoryId).toBeNull();
  });
});

describe("assistant", () => {
  const askIt = (question: string, headers = admin) => request(app).post("/api/v1/assistant/ask").set(headers).send({ question });
  const call = (input: object, id = "t1") => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id, name: "open_report", input }] });
  const say = (text: string, stop_reason = "end_turn") => ({ stop_reason, content: [{ type: "text", text }] });
  const result = () => ai.requests.at(-1)!.messages.at(-1).content[0] as { content: string; is_error?: boolean };

  it("answers from the company's own reports", async () => {
    expect((await askIt("What did we sell?")).status).toBe(409);
    await settings({ receiptReading: true, assistant: true });
    ai.replies = [call({ report: "invoice-list", from: "2026-01-01", to: "2027-12-31" }), say("You invoiced RWF 5,000.")];
    const r = await askIt("What did we sell?");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.answer).toBe("You invoiced RWF 5,000.");
    expect(r.body.data.reports).toEqual([{ id: "invoice-list", name: "Invoice list", from: "2026-01-01", to: "2027-12-31" }]);
    expect(result().content).toContain("Keza");
    // The service's own turn goes back untouched.
    expect(ai.requests[1].messages[1].content).toEqual(call({ report: "invoice-list", from: "2026-01-01", to: "2027-12-31" }).content);
    ai.replies = [call({ report: "invoice-list", from: "2026-01-01", to: "2027-12-31" }), say("Nothing yet.")];
    await askIt("What did we sell?", other);
    expect(result().content).not.toContain("Keza");
  });

  it("offers and opens only the reports the person may see", async () => {
    const manager = authHeaders(orgId, "BRANCH_MANAGER", 7);
    const mayTax = hasCapability("BRANCH_MANAGER", "tax:view");
    ai.replies = [call({ report: "vat", from: "2026-01-01", to: "2026-12-31" }), say("I can't see that report.")];
    const r = await askIt("How much VAT do we owe?", manager);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const offered = ai.requests[0].tools[0].input_schema.properties.report.enum as string[];
    expect(offered.includes("vat")).toBe(Boolean(mayTax));
    expect(Boolean(result().is_error)).toBe(!mayTax);
    expect(offered.length).toBeGreaterThan(3);
    expect((await askIt("Hello", authHeaders(orgId, "SELLER", 8))).status).toBe(403);
  });

  it("handles bad tool input, refusals and answers that never end", async () => {
    ai.replies = [call({ report: "vat", from: "soon", to: "later" }), say("Which dates?")];
    expect((await askIt("VAT?")).status).toBe(200);
    expect(result().is_error).toBe(true);
    ai.replies = [say("", "refusal")];
    expect((await askIt("Hmm")).status).toBe(422);
    ai.replies = Array.from({ length: 9 }, () => call({ report: "vat", from: "2026-01-01", to: "2026-01-31" }));
    expect((await askIt("Loop")).status).toBe(422);
    ai.replies = [];
    expect((await askIt("Broken account")).status).toBe(502);
  });

  it("has only tools that read", async () => {
    ai.replies = [say("ok")];
    await askIt("Post a journal for me");
    expect(ai.requests[0].tools.map((t: { name: string }) => t.name)).toEqual(["open_report", "list_expense_categories"]);
  });
});
