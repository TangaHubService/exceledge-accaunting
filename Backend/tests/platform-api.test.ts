import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sendMail, sentMail } from "../src/lib/mailer";
import { prisma } from "../src/lib/prisma";
import { practiceIdFor } from "../src/lib/practice";
import { changesQuery, changesSince } from "../src/modules/platform/change-feed.service";
import { deliverDueEmails } from "../src/modules/notifications/email-outbox.service";
import { notify } from "../src/modules/notifications/notification.service";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const orgId = 97301;
const otherOrg = 97302;
let h: Record<string, string>;
let companyId: string;
let customerId: string;
let n = 0;
const fresh = () => `platform-${Date.now()}-${++n}`;
const issue = async (scopes: string[], headers = h) => {
  const res = await request(app).post("/api/v1/books/api-keys").set(headers).send({ name: "Shop", scopes });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { "X-API-Key": res.body.data.token as string };
};
const post = (key: Record<string, string>, url: string, body: object, idem: string | null = fresh()) => {
  const r = request(app).post(`/api/v1${url}`).set(key);
  return (idem ? r.set("Idempotency-Key", idem) : r).send(body);
};
const invoice = () => ({ customerId, invoiceDate: "2026-03-04", lines: [{ description: "Cement", quantity: 1, unitPrice: 20_000, taxCode: "VAT18" }] });

beforeAll(async () => {
  await prisma.$connect();
  for (const o of [orgId, otherOrg, practiceIdFor(orgId) as unknown as number]) await resetCompany(o);
  h = await activateCompany(app, orgId, { name: "Platform", tin: "555447301" });
  await activateCompany(app, otherOrg, { name: "Other", tin: "555447302" });
  await request(app).get("/api/v1/tax/settings").set(h);
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
});

describe("API keys that can write", () => {
  it("creates a customer and an invoice once, recorded as made by a key", async () => {
    const key = await issue(["ar:manage"]);
    const c = await post(key, "/ar/customers", { name: "From the shop", customerType: "CREDIT", creditLimit: 1e9 });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    customerId = c.body.data.id;
    const idem = fresh();
    const [a, b] = await Promise.all([post(key, "/ar/invoices", invoice(), idem), post(key, "/ar/invoices", invoice(), idem)]);
    expect([a.status, b.status], JSON.stringify([a.body, b.body])).toEqual([201, 201]);
    expect(a.body.data.id).toBe(b.body.data.id);
    expect(await prisma.arInvoice.count({ where: { companyId } })).toBe(1);
    const seen = await prisma.auditEvent.findFirstOrThrow({ where: { companyId, entityType: "ArInvoice", action: "POST" } });
    expect(seen).toMatchObject({ erpRole: "API_KEY", erpUserId: 441 });
    expect((await request(app).get(`/api/v1/ar/invoices/${a.body.data.id}`).set(key)).status).toBe(200);
  });

  it("needs an Idempotency-Key and the right scope, and stays off everything else", async () => {
    const ar = await issue(["ar:manage"]);
    expect((await post(ar, "/ar/customers", { name: "X" }, null)).status).toBe(400);
    expect((await post(ar, "/ap/suppliers", { name: "X" })).status).toBe(403);
    expect((await post(await issue(["ar:view"]), "/ar/customers", { name: "X" })).status).toBe(403);
    const all = await issue(["ar:manage", "ap:manage", "expense:manage", "report:view", "gl:view"]);
    const inv = await prisma.arInvoice.findFirstOrThrow({ where: { companyId } });
    for (const url of [`/ar/invoices/${inv.id}/void`, "/ar/refunds", "/ap/payments", "/books/api-keys", "/books/webhooks", "/expenses/categories", "/platform/practice", "/journals"]) {
      expect([401, 403], url).toContain((await post(all, url, { reason: "try it" })).status);
    }
    expect((await prisma.arInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe("POSTED");
    expect((await request(app).get("/api/v1/expenses").set(ar)).status).toBe(403);
  });

  it("saves expenses as drafts only", async () => {
    const key = await issue(["expense:manage"]);
    const categoryId = (await request(app).get("/api/v1/expenses/categories").set(key)).body.data[0].id;
    const body = { expenseDate: "2026-03-09", categoryId, net: 5000 };
    expect((await post(key, "/expenses", { ...body, submit: true, post: true })).status).toBe(400);
    const res = await post(key, "/expenses", body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.status).toBe("DRAFT");
  });

  it("can't be given more access than the person issuing it has", async () => {
    const res = await request(app).post("/api/v1/books/api-keys").set(authHeaders(orgId, "SELLER", 9)).send({ name: "X", scopes: ["ar:manage"] });
    expect(res.status).toBe(403);
  });

  it("lists every write in the API reference", async () => {
    const { paths, webhooks } = (await request(app).get("/api/v1/openapi.json")).body;
    expect(paths["/api/v1/ar/invoices"].post.summary).toBeTruthy();
    expect(paths["/api/v1/ar/customers/{id}"].patch.summary).toBeTruthy();
    expect(paths["/api/v1/platform/changes"].get).toBeTruthy();
    expect(Object.keys(webhooks)).toContain("invoice.created");
  });
});

describe("Webhooks and the change feed", () => {
  it("queues a webhook with the document, and none when the document is refused", async () => {
    const hook = await request(app).post("/api/v1/books/webhooks").set(h).send({ url: "https://example.com/hook", events: ["invoice.created", "invoice.voided"] });
    expect(hook.status, JSON.stringify(hook.body)).toBe(201);
    const key = await issue(["ar:manage"]);
    const made = await post(key, "/ar/invoices", invoice());
    expect((await post(key, "/ar/invoices", { ...invoice(), invoiceDate: "2020-01-01" })).status).toBeGreaterThanOrEqual(400);
    const rows = await prisma.webhookDelivery.findMany({ where: { companyId } });
    expect(rows.map((r) => r.event)).toEqual(["invoice.created"]);
    expect(rows[0].payload).toMatchObject({ practice: false, data: { record: "invoice", id: made.body.data.id } });
  });

  it("pages through changes in order, only for this company and only what the caller may see", async () => {
    const later = new Date(Date.now() + 120_000);
    const all = await changesSince(companyId, changesQuery.parse({ limit: 500 }), () => true, later);
    expect(all.changes.length).toBeGreaterThan(3);
    const walked: unknown[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 100; i++) {
      const page = await changesSince(companyId, changesQuery.parse({ limit: 2, cursor }), () => true, later);
      walked.push(...page.changes);
      cursor = page.nextCursor ?? undefined;
      if (!page.hasMore) break;
    }
    expect(walked).toEqual(all.changes);
    const ap = await changesSince(companyId, changesQuery.parse({}), (c) => c === "ap:view", later);
    expect(ap.changes.filter((c) => c.record === "invoice" || c.record === "customer")).toEqual([]);
  });

  it("holds back very recent changes and refuses a made-up cursor", async () => {
    const key = await issue(["ar:view"]);
    const res = await request(app).get("/api/v1/platform/changes").set(key);
    expect(res.status).toBe(200);
    expect(res.body.data.changes).toEqual([]);
    expect((await request(app).get("/api/v1/platform/changes?cursor=nonsense").set(key)).status).toBe(400);
  });
});

describe("Practice company", () => {
  const inside = (headers = h) => ({ ...headers, "X-Practice-Company": "1" });

  it("opens once with example records whose books agree, and leaves the real books alone", async () => {
    const before = await prisma.glEntry.count({ where: { companyId } });
    expect((await request(app).get("/api/v1/ar/invoices").set(inside())).status).toBe(409);
    const [a, b] = await Promise.all([1, 2].map(() => request(app).post("/api/v1/platform/practice").set(h).send({})));
    expect([a.status, b.status], JSON.stringify([a.body, b.body])).toEqual([200, 200]);
    expect([a.body.data.created, b.body.data.created].sort()).toEqual([false, true]);
    expect((await request(app).get("/api/v1/ar/customers").set(inside())).text).toContain("Example Hotel");
    expect((await request(app).get("/api/v1/ar/customers").set(h)).text).not.toContain("Example Hotel");
    const check = await request(app).post("/api/v1/books/integrity/run").set(inside()).send({});
    expect(check.body.data.errors, JSON.stringify(check.body)).toBe(0);
    expect(await prisma.glEntry.count({ where: { companyId } })).toBe(before);
  });

  it("gives another organization its own, not this one's", async () => {
    expect((await request(app).get("/api/v1/ar/customers").set(inside(authHeaders(otherOrg)))).status).toBe(409);
  });

  it("keeps the person's own access", async () => {
    expect((await request(app).get("/api/v1/ar/customers").set(inside(authHeaders(orgId, "SELLER", 9)))).status).toBe(403);
    expect((await request(app).post("/api/v1/platform/practice").set(authHeaders(orgId, "SELLER", 9)).send({ restart: true })).status).toBe(403);
  });

  it("never emails anyone", async () => {
    const practice = await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: practiceIdFor(orgId) } });
    const count = sentMail.length;
    await expect(sendMail({ companyId: practice.id, to: "a@example.com", subject: "x", text: "x" })).rejects.toThrow(/doesn't send emails/);
    expect(sentMail.length).toBe(count);
    await notify({ companyId: practice.id, title: "Practice alert", body: "x", severity: "CRITICAL" });
    const sentTo: unknown[] = [];
    await deliverDueEmails(new Date(Date.now() + 60_000), async (m) => { sentTo.push(m.organizationId); return { recipients: 1 }; });
    expect(sentTo).not.toContain(practiceIdFor(orgId));
  });

  it("starts again with fresh books and stops the old keys", async () => {
    const key = await issue(["ar:manage"], inside());
    const c = await post(key, "/ar/customers", { name: "Made in practice" });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(await prisma.customer.count({ where: { companyId, name: "Made in practice" } })).toBe(0);
    expect((await request(app).post("/api/v1/platform/practice").set(inside()).send({ restart: true })).status).toBe(409);
    expect((await request(app).post("/api/v1/platform/practice").set(h).send({ restart: true })).body.data.created).toBe(true);
    expect((await request(app).get("/api/v1/ar/customers").set(inside())).text).not.toContain("Made in practice");
    expect((await request(app).get("/api/v1/ar/customers").set(key)).status).toBe(401);
  });
});
