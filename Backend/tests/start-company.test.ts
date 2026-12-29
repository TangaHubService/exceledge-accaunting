import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { authHeaders, resetCompany } from "./helpers";

const app = createApp();
const [newOrg, erpOrg] = [95711, 95712];
const start = (org: number, body: object, role = "ADMIN") => request(app).post("/api/v1/setup/start").set(authHeaders(org, role)).send(body);
const company = (org: number) => prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(org) }, include: { profile: true, inventorySettings: true } });

beforeAll(async () => {
  await resetCompany(newOrg);
  await resetCompany(erpOrg);
});

describe("a business that signs up from this app", () => {
  it("opens with its name and keeps its stock here, once", async () => {
    const both = await Promise.all([start(newOrg, { registeredName: "Fresh Start Ltd", businessEmail: "hi@fresh.test" }), start(newOrg, { registeredName: "Fresh Start Ltd" })]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(both.filter((r) => r.body.data.started)).toHaveLength(1);
    const c = await company(newOrg);
    expect([c.name, c.profile?.registeredName, c.profile?.country, c.inventorySettings?.stockOwner]).toEqual(["Fresh Start Ltd", "Fresh Start Ltd", "RW", "ACCOUNTING"]);
  });

  it("is ready to invoice after the recommended setup, and only sets up once", async () => {
    const go = (body: object, role = "ADMIN") => request(app).post("/api/v1/setup/recommended").set(authHeaders(newOrg, role)).send(body);
    const body = { taxIdentificationNumber: "123456789", booksStart: `${new Date().getUTCFullYear()}-01-01` };
    expect((await go({ ...body, taxIdentificationNumber: "12" })).body.error).toContain("9 digits");
    expect((await go({ ...body, booksStart: "2015-01-01" })).body.error).toContain("five years");
    expect((await company(newOrg)).profile?.taxIdentificationNumber).toBeNull();
    expect((await go(body, "ACCOUNTANT")).status).toBe(403);
    const twice = await Promise.all([go(body), go(body)]);
    expect(twice.map((r) => r.status).sort(), JSON.stringify(twice.map((r) => r.body.error))).toEqual([200, 400]);
    const h = authHeaders(newOrg);
    const customer = await request(app).post("/api/v1/ar/customers").set(h).send({ name: "First Customer", customerType: "CREDIT", creditLimit: 100_000 });
    const today = new Date().toISOString().slice(0, 10);
    const sale = await request(app).post("/api/v1/ar/invoices").set(h).send({ customerId: customer.body.data.id, invoiceDate: today, dueDate: today, lines: [{ description: "Work", quantity: 1, unitPrice: 1000, taxCode: "VAT18" }] });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(Number(sale.body.data.gross)).toBe(1180);
    expect((await company(newOrg)).inventorySettings?.stockOwner).toBe("ACCOUNTING");
  });

  it("never changes a company whose setup has begun", async () => {
    await request(app).put("/api/v1/setup/profile").set(authHeaders(erpOrg)).send({ registeredName: "Linked Ltd" });
    expect((await start(erpOrg, { registeredName: "Other name" })).body.data).toEqual({ started: false });
    const c = await company(erpOrg);
    expect(c.profile?.registeredName).toBe("Linked Ltd");
    expect(c.inventorySettings?.stockOwner ?? "ERP").toBe("ERP");
  });

  it("needs a name and the right to set up", async () => {
    expect((await start(newOrg, { registeredName: " " })).body.error).toBe("Enter the business name");
    expect((await start(newOrg, { registeredName: "X Ltd" }, "SELLER")).status).toBe(403);
  });
});
