import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { readJpeg } from "../src/lib/jpeg";
import { prisma } from "../src/lib/prisma";
import { invoicePdf } from "../src/modules/print/print.service";
import { senderFor } from "../src/modules/ar/customer-email.service";
import { pinToday } from "./clock";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

pinToday("2026-12-28");

const app = createApp();
const orgId = 96971;
let h: Record<string, string>;
let companyId: string;
const put = (url: string, body: object, as = h) => request(app).put(`/api/v1${url}`).set(as).send(body);
const get = (url: string, as = h) => request(app).get(`/api/v1${url}`).set(as);
const settings = (section: string, values: Record<string, unknown>) => put(`/workspace/records/settings/${section}`, { values });

/** A JPEG as far as its headers go: 4 pixels wide, 2 high, three colours, with an extra block before the frame. */
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xc0, 0, 17, 8, 0, 2, 0, 4, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const asUrl = (data: Buffer, type = "jpeg") => `data:image/${type};base64,${data.toString("base64")}`;

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(orgId);
  h = await activateCompany(app, orgId, { name: "Real Data", tin: "555444971" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
});

describe("Logo and colour on documents", () => {
  let invoiceId: string;
  const pdf = async () => (await invoicePdf(companyId, invoiceId)).pdf.toString("latin1");

  it("reads a JPEG's size and refuses anything that isn't one", () => {
    expect(readJpeg(jpeg)).toMatchObject({ width: 4, height: 2, colours: 3 });
    expect(readJpeg(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(readJpeg(jpeg.subarray(0, 12))).toBeNull();
  });

  it("prints the saved logo and colour on the invoice, once per document", async () => {
    const customerId = (await request(app).post("/api/v1/ar/customers").set(h).send({ name: "Logo Ltd", customerType: "CREDIT", creditLimit: 1e9 })).body.data.id;
    const lines = Array.from({ length: 90 }, (_, i) => ({ description: `Line ${i + 1}`, quantity: 1, unitPrice: 1000 }));
    invoiceId = (await request(app).post("/api/v1/ar/invoices").set(h).send({ customerId, invoiceDate: "2026-03-10", lines })).body.data.id;
    const plain = await pdf();
    expect(plain).not.toContain("/Subtype /Image");
    expect(plain).not.toMatch(/ rg /);

    expect((await put("/setup/logo", { logo: asUrl(jpeg) })).status).toBe(200);
    expect((await settings("form-style", { color: "#ff0000", heading: "Invoice" })).status).toBe(200);
    const branded = await pdf();
    expect(branded.match(/\/Subtype \/Image/g)).toHaveLength(1);
    expect(branded).toContain("/Width 4 /Height 2 /ColorSpace /DeviceRGB");
    expect(branded).toContain("q 1.000 0.000 0.000 rg 1.000 0.000 0.000 RG");
    // The cross-reference table still points at every object, including the logo after the pages.
    const start = Number(/startxref\n(\d+)/.exec(branded)![1]);
    const offsets = [...branded.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    offsets.forEach((at, i) => expect(branded.slice(at, at + 12)).toMatch(new RegExp(`^${i + 1} 0 obj`)));
    const pages = (branded.match(/\/Type \/Page /g) ?? []).length;
    expect(pages).toBeGreaterThan(1);
    expect(branded.match(/\/Logo \d+ 0 R/g)).toHaveLength(pages);
  });

  it("keeps the logo when company details change, keeps the picture out of the audit trail, and removes it", async () => {
    await put("/setup/profile", { tradingName: "Real Data Shop" });
    const row = await prisma.companyProfile.findUniqueOrThrow({ where: { companyId } });
    expect(row.logoUrl).toBe(asUrl(jpeg));
    const events = await prisma.auditEvent.findMany({ where: { companyId, entityType: "CompanyProfile" } });
    expect(events.some((e) => JSON.stringify(e.afterJson).includes('"logo":"changed"'))).toBe(true);
    expect(JSON.stringify(events)).not.toContain("base64");
    expect((await put("/setup/logo", { logo: null })).status).toBe(200);
    expect(await pdf()).not.toContain("/Subtype /Image");
  });

  it("refuses other files, oversized pictures and people who can't change settings", async () => {
    expect((await put("/setup/logo", { logo: asUrl(Buffer.from("not a picture")) })).status).toBe(400);
    expect((await put("/setup/logo", { logo: asUrl(jpeg, "svg+xml") })).status).toBe(400);
    expect((await put("/setup/logo", { logo: "https://elsewhere.example/logo.jpg" })).status).toBe(400);
    expect((await put("/setup/logo", { logo: asUrl(Buffer.concat([jpeg, Buffer.alloc(110 * 1024)])) })).body.error).toMatch(/too large/);
    expect((await put("/setup/logo", { logo: null }, authHeaders(orgId, "SELLER", 9))).status).toBe(403);
  });

  it("uses the contact details chosen for customers", async () => {
    await settings("company-contact", { email: "billing@example.test", address: "KG 7 Ave" });
    const text = await pdf();
    expect(text).toContain("billing@example.test");
    expect(text).toContain("KG 7 Ave");
    expect((await senderFor(companyId)).replyTo).toBe("billing@example.test");
  });
});

describe("Audit trail pages", () => {
  it("pages and filters on the server, and lists only what is in this company's trail", async () => {
    const first = (await get("/audit/page?pageSize=5")).body.data;
    const second = (await get("/audit/page?pageSize=5&page=2")).body.data;
    expect(first.rows).toHaveLength(5);
    expect(first.total).toBe(await prisma.auditEvent.count({ where: { companyId } }));
    expect(second.rows.map((r: { id: string }) => r.id)).not.toContain(first.rows[0].id);
    expect(first.entityTypes).toContain("ArInvoice");
    expect(first.entityTypes).toHaveLength(new Set(first.entityTypes).size);

    const profile = (await get("/audit/page?entityType=CompanyProfile&pageSize=100")).body.data;
    expect(profile.rows.length).toBeGreaterThan(0);
    expect(profile.rows.every((r: { entityType: string }) => r.entityType === "CompanyProfile")).toBe(true);
  });

  it("finds what the app did on its own, by exact times, and refuses a bad date", async () => {
    await prisma.auditEvent.create({ data: { companyId, erpUserId: 0, action: "RUN", entityType: "Schedule", createdAt: new Date("2026-02-03T22:30:00Z") } });
    const own = (await get("/audit/page?userId=0&entityType=Schedule")).body.data;
    expect(own.total).toBe(1);
    // 3 February 22:30 UTC is already 4 February in Kigali.
    const day = (from: string, to: string) => get(`/audit/page?entityType=Schedule&from=${from}&to=${to}`);
    expect((await day("2026-02-03T22:00:00.000Z", "2026-02-04T21:59:59.999Z")).body.data.total).toBe(1);
    expect((await day("2026-02-02T22:00:00.000Z", "2026-02-03T21:59:59.999Z")).body.data.total).toBe(0);
    expect((await get("/audit/page?from=yesterday")).status).toBe(400);
    expect((await get("/audit/export.csv?from=yesterday")).status).toBe(400);
  });

  it("never shows another company's trail", async () => {
    await resetCompany(orgId + 1);
    const other = await activateCompany(app, orgId + 1, { name: "Next Door", tin: "555444972" });
    const mine = (await get("/audit/page?entityType=ArInvoice", other)).body.data;
    expect(mine.total).toBe(0);
    expect(mine.entityTypes).not.toContain("Schedule");
  });
});

describe("A person's own menu", () => {
  const menu = (as = h) => get("/workspace/records/menu", as);
  const choice = { order: ["banking", "sales"], unpinned: ["stock"], bookmarks: [{ label: "Bills", to: "/bills" }] };

  it("keeps bookmarks and pinned groups for that person only", async () => {
    expect((await put("/workspace/records/menu/mine", choice)).status).toBe(200);
    expect((await menu()).body.data).toEqual([{ ...choice, id: "mine" }]);
    expect((await menu(authHeaders(orgId, "ACCOUNTANT", 77))).body.data).toEqual([]);
  });

  it("lets a manager who can't change company settings arrange their menu", async () => {
    const manager = authHeaders(orgId, "BRANCH_MANAGER", 78);
    expect((await put("/workspace/records/menu/mine", { ...choice, unpinned: [] }, manager)).status).toBe(200);
    expect((await menu(manager)).body.data[0].unpinned).toEqual([]);
    expect((await menu()).body.data[0].unpinned).toEqual(["stock"]);
  });

  it("does not carry to another company", async () => {
    await resetCompany(orgId + 1);
    const other = await activateCompany(app, orgId + 1, { name: "Other Menu", tin: "555444972" });
    expect((await menu(other)).body.data).toEqual([]);
  });
});
