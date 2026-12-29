import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { pinToday } from "./clock";
import { authHeaders, resetCompany } from "./helpers";

pinToday("2026-11-25");

const app = createApp();
const orgId = 94711;
const otherOrgId = 94712;
const PAID = 1_005;
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** More settled documents than any list limit, all due before the few still open. Rows go in directly so this stays fast. */
describe("Open bills and dashboard totals in a company with a long history", () => {
  const headers = authHeaders(orgId);
  const get = async (path: string) => {
    const res = await request(app).get(`/api/v1${path}`).set(headers);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data;
  };
  let supplierId: string;
  let dollarSupplierId: string;

  async function seed(org: number, paid: number) {
    await resetCompany(org);
    await request(app).get("/api/v1/setup/dashboard").set(authHeaders(org));
    const { id: companyId } = await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(org) } });
    const supplier = await prisma.supplier.create({ data: { companyId, code: "S1", name: "Cimerwa" } });
    const dollarSupplier = await prisma.supplier.create({ data: { companyId, code: "S2", name: "Dubai Steel", currency: "USD" } });
    const customer = await prisma.customer.create({ data: { companyId, code: "C1", name: "Kigali Hotel" } });
    const dollarCustomer = await prisma.customer.create({ data: { companyId, code: "C2", name: "Nairobi Lodge", currency: "USD" } });
    const doc = (n: number, o: { gross: number; paid?: number; credited?: number; due: string; usd?: boolean; void?: boolean }) => ({
      number: String(n).padStart(5, "0"),
      usd: Boolean(o.usd),
      data: {
        companyId, dueDate: day(o.due), net: o.gross, gross: o.gross, amountPaid: o.paid ?? 0, amountCredited: o.credited ?? 0,
        currency: o.usd ? "USD" : "RWF", exchangeRate: o.usd ? 1_400 : 1, status: o.void ? ("REVERSED" as const) : ("POSTED" as const),
      },
    });
    const docs = [
      ...Array.from({ length: paid }, (_, i) => doc(i + 1, { gross: 1_000, paid: 1_000, due: "2026-02-01" })),
      doc(90_001, { gross: 1_000, paid: 600, credited: 400, due: "2026-03-01" }),
      doc(90_002, { gross: 9_000, due: "2026-03-01", void: true }),
      doc(90_003, { gross: 50_000, paid: 20_000, credited: 5_000, due: "2026-11-24" }),
      doc(90_004, { gross: 100, paid: 99.9999, due: "2026-11-25" }),
      doc(90_005, { gross: 100, due: "2026-12-20", usd: true }),
    ];
    await prisma.apBill.createMany({
      data: docs.map((d) => ({ ...d.data, supplierId: d.usd ? dollarSupplier.id : supplier.id, billNumber: `BILL-${d.number}`, billDate: day("2026-01-02"), tags: d.usd ? ["import"] : [] })),
    });
    // Invoices are listed newest first, so the open ones here are the oldest.
    await prisma.arInvoice.createMany({
      data: docs.map((d) => ({ ...d.data, customerId: d.usd ? dollarCustomer.id : customer.id, invoiceNumber: `INV-${d.number}`, invoiceDate: day(Number(d.number) > 90_000 ? "2026-01-02" : "2026-01-20") })),
    });
    return { supplierId: supplier.id, dollarSupplierId: dollarSupplier.id };
  }

  beforeAll(async () => {
    await prisma.$connect();
    ({ supplierId, dollarSupplierId } = await seed(orgId, PAID));
    await seed(otherOrgId, 1);
  });
  afterAll(async () => {
    await resetCompany(orgId);
    await resetCompany(otherOrgId);
    await prisma.$disconnect();
  });

  const OPEN = ["BILL-90003", "BILL-90004", "BILL-90005"];

  it("lists every bill still owed, whatever was paid before it", async () => {
    const rows = await get("/ap/bills");
    expect(rows.map((r: { billNumber: string }) => r.billNumber)).toEqual(OPEN);
    expect(rows[0]).toMatchObject({ supplierId, supplierCode: "S1", supplierName: "Cimerwa", dueDate: "2026-11-24T00:00:00.000Z", gross: 50_000, paid: 20_000, credited: 5_000, outstanding: 25_000 });
    expect(rows[1].outstanding).toBe(0.0001);
  });

  it("still narrows by supplier and tag", async () => {
    expect((await get(`/ap/bills?supplierId=${supplierId}`)).map((r: { billNumber: string }) => r.billNumber)).toEqual(OPEN.slice(0, 2));
    expect((await get("/ap/bills?tag=import")).map((r: { billNumber: string }) => r.billNumber)).toEqual(OPEN.slice(2));
    expect(await get("/ap/bills?tag=none")).toEqual([]);
    expect(await get(`/ap/bills?supplierId=${supplierId}&tag=import`)).toEqual([]);
  });

  it("puts every open bill on the supplier statement, and every bill on the full one", async () => {
    const outstanding = await get(`/ap/suppliers/${supplierId}/statement`);
    expect(outstanding.rows).toHaveLength(2);
    expect(outstanding.totalOutstanding).toBe(25_000.0001);
    const full = await get(`/ap/suppliers/${supplierId}/statement?type=FULL`);
    expect(full.rows).toHaveLength(PAID + 3);
    expect(full.totalOutstanding).toBe(25_000.0001);
  });

  it("does not cut off the list of all bills", async () => {
    expect(await get("/ap/bills?status=ALL")).toHaveLength(PAID + 4);
  });

  // Posted: 1,005 settled + 1,000 + 50,000 + 100 + USD 100 at 1,400. The reversed 9,000 is not billed value.
  const TOTALS = { gross: PAID * 1_000 + 1_000 + 50_000 + 100 + 140_000, outstanding: 165_000.0001, overdue: 25_000 };

  it("totals payables on the server, in the company's currency", async () => {
    expect(await get("/ap/bills/totals")).toEqual({ ...TOTALS, top: [{ id: dollarSupplierId, name: "Dubai Steel", outstanding: 140_000 }, { id: supplierId, name: "Cimerwa", outstanding: 25_000.0001 }] });
  });

  it("totals receivables on the server, in the company's currency", async () => {
    const totals = await get("/ar/invoices/totals");
    expect(totals).toMatchObject(TOTALS);
    expect(totals.top.map((t: { name: string; outstanding: number }) => [t.name, t.outstanding])).toEqual([["Nairobi Lodge", 140_000], ["Kigali Hotel", 25_000.0001]]);
  });

  it("answers zero for a company with no documents", async () => {
    await resetCompany(otherOrgId);
    await request(app).get("/api/v1/setup/dashboard").set(authHeaders(otherOrgId));
    const res = await request(app).get("/api/v1/ap/bills/totals").set(authHeaders(otherOrgId));
    expect(res.body.data).toEqual({ gross: 0, outstanding: 0, overdue: 0, top: [] });
  });
});
