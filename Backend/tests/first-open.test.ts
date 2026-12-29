import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { activateCompany, resetCompany } from "./helpers";

const app = createApp();
const orgId = 96971;
let h: Record<string, string>;
let companyId: string;

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(orgId);
  h = await activateCompany(app, orgId, { name: "First Open", tin: "555444971" });
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
});

/** A screen loads several things at once, and the first of them creates the company's default records. */
describe("Opening a screen for the first time in a new company", () => {
  it.each([
    ["expenses", ["/expenses/dashboard", "/expenses/categories"], () => prisma.expenseCategory.count({ where: { companyId } })],
    ["fixed assets", ["/fixed-assets/dashboard", "/fixed-assets/categories"], () => prisma.fixedAssetCategory.count({ where: { companyId } })],
    ["tax", ["/tax/dashboard", "/tax/settings"], () => prisma.taxCode.count({ where: { companyId } })],
  ] as const)("loads every part of %s and creates the defaults once", async (_name, urls, count) => {
    const all = await Promise.all([...urls, ...urls, ...urls].map((url) => request(app).get(`/api/v1${url}`).set(h)));
    expect(all.map((r) => r.status)).toEqual(all.map(() => 200));
    const created = await count();
    expect(created).toBeGreaterThan(3);
    await request(app).get(`/api/v1${urls[0]}`).set(h);
    expect(await count()).toBe(created);
  });
});
