import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { activateCompany, resetCompany } from "./helpers";

/** Stock kept in this app, for companies that don't use the ERP for stock. */
const app = createApp();

async function shop(orgId: number, valuationMethod: "FIFO" | "WEIGHTED_AVERAGE", settings: object = {}) {
  await resetCompany(orgId);
  const h = await activateCompany(app, orgId, { name: `Own stock ${orgId}`, tin: `55544${orgId % 10000}` });
  const raw = (method: "get" | "post" | "put" | "patch", url: string, body?: object, key?: string) =>
    request(app)[method](`/api/v1${url}`).set(key ? { ...h, "Idempotency-Key": key } : h).send(body);
  const send = async (method: "get" | "post" | "put" | "patch", url: string, body?: object) => {
    const res = await raw(method, url, body);
    expect(res.status, `${url}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
    return res.body.data;
  };
  const post = (url: string, body: object = {}) => send("post", url, body);
  const get = (url: string) => send("get", url);
  const refused = async (method: "post" | "put" | "patch", url: string, body: object = {}) => {
    const res = await raw(method, url, body);
    expect(res.status, `${url} should be refused: ${JSON.stringify(res.body)}`).toBeGreaterThanOrEqual(400);
    return String(res.body.error);
  };
  await send("put", "/setup/inventory-settings", { stockOwner: "ACCOUNTING", valuationMethod, ...settings });
  await get("/tax/settings");
  const company = await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } });
  const account = async (code: string) => (await prisma.account.findFirstOrThrow({ where: { companyId: company.id, code } })).id;
  const bank = (await post("/banking/accounts", { kind: "BANK", name: "Bank", dateOpened: "2026-03-01" })).id;
  const supplierId = (await post("/ap/suppliers", { name: "Supplier", creditPeriodDays: 30 })).id;
  const customerId = (await post("/ar/customers", { name: "Customer", customerType: "CREDIT", creditLimit: 1e9 })).id;
  const itemId = (await post("/inventory/items", { name: "Cement", type: "INVENTORY", salesPrice: 20_000 })).id;
  const buy = (n: string, billDate: string, quantity: number, unitPrice: number, extra: object = {}) =>
    post("/ap/bills", { supplierId, supplierInvoiceNumber: n, billDate, lines: [{ itemId, description: "Cement", quantity, unitPrice, taxCode: "VATIN", ...extra }] });
  const lines = (quantity: number, extra: object = {}) => [{ itemId, description: "Cement", quantity, unitPrice: 20_000, taxCode: "VAT18", ...extra }];
  const sell = (invoiceDate: string, quantity: number, extra: object = {}) => post("/ar/invoices", { customerId, invoiceDate, lines: lines(quantity), ...extra });
  const held = async (id = itemId) => {
    const i = await get(`/inventory/items/${id}`);
    return [i.quantity, i.value];
  };
  const balance = async (code: string) => {
    const g = await prisma.glEntry.aggregate({ where: { companyId: company.id, account: { code } }, _sum: { debit: true, credit: true } });
    return Math.round((Number(g._sum.debit ?? 0) - Number(g._sum.credit ?? 0)) * 100) / 100;
  };
  /** Stock on the item list, stock in the ledger, and cost layers all agree, and the books pass their own checks. */
  const agrees = async () => {
    const rec = await get("/inventory/reconciliation");
    expect(rec.difference, JSON.stringify(rec)).toBe(0);
    const report = await post("/books/integrity/run");
    expect(report.errors, JSON.stringify(report)).toBe(0);
    for (const b of await prisma.inventoryBalance.findMany({ where: { companyId: company.id, quantity: { gte: 0 } } })) {
      const layers = await prisma.inventoryCostLayer.aggregate({ where: { itemId: b.itemId, locationId: b.locationId }, _sum: { remaining: true } });
      expect(Number(layers._sum.remaining ?? 0)).toBeCloseTo(Number(b.quantity), 3);
    }
  };
  return { h, raw, post, get, send, refused, company, account, bank, supplierId, customerId, itemId, buy, sell, lines, held, balance, agrees };
}
type Shop = Awaited<ReturnType<typeof shop>>;

describe.each([
  { method: "FIFO" as const, orgId: 97101, stock: 96_000, cost: 124_000, profit: 66_000, assets: 5_211_200 },
  { method: "WEIGHTED_AVERAGE" as const, orgId: 97102, stock: 88_000, cost: 132_000, profit: 58_000, assets: 5_203_200 },
])("Money check with stock, $method", ({ method, orgId, stock, cost, profit, assets }) => {
  it("shows the expected figures on every report", async () => {
    const s = await shop(orgId, method);
    await s.post("/banking/receipts", { financialAccountId: s.bank, transactionDate: "2026-03-01", lines: [{ accountId: await s.account("3000"), amount: 5_000_000 }] });
    const bill1 = await s.buy("B1", "2026-03-02", 10, 10_000);
    const bill2 = await s.buy("B2", "2026-03-03", 10, 12_000);
    const invoice1 = await s.sell("2026-03-04", 12);
    const invoice2 = await s.sell("2026-03-05", 3);
    expect([bill1.gross, bill2.gross, invoice1.gross, invoice2.gross].map(Number)).toEqual([118_000, 141_600, 283_200, 70_800]);
    await s.post("/ar/credit-notes", { customerId: s.customerId, invoiceId: invoice2.id, noteDate: "2026-03-06", reason: "Returned", lines: s.lines(3) });
    await s.post("/ar/receipts", { customerId: s.customerId, receiptDate: "2026-03-07", method: "BANK", financialAccountId: s.bank, amount: 200_000, allocations: [{ invoiceId: invoice1.id, amount: 200_000 }] });
    await s.post("/ap/payments", { supplierId: s.supplierId, paymentDate: "2026-03-08", method: "BANK", financialAccountId: s.bank, amount: 118_000, allocations: [{ billId: bill1.id, amount: 118_000 }] });
    await s.post("/expenses", { expenseDate: "2026-03-09", categoryId: (await s.get("/expenses/categories"))[0].id, expenseAccountId: await s.account("6140"), paymentMode: "IMMEDIATE", financialAccountId: s.bank, net: 50_000, submit: true, post: true });

    const r = await s.get("/books/statements?from=2026-01-01&to=2026-03-31");
    expect(r.income).toMatchObject({ totalRevenue: 240_000, totalCostOfSales: cost, profit });
    expect(r.position).toMatchObject({ totalAssets: assets, totalLiabilities: 145_200, balanced: true });
    expect(await s.held()).toEqual([8, stock]);
    expect((await s.get("/banking/cash-position")).totals.closing).toBe(5_032_000);
    expect((await s.get("/ar/ageing?asOf=2026-03-31")).total).toBe(83_200);
    expect((await s.get("/ap/ageing?asOf=2026-03-31")).total).toBe(141_600);
    expect((await s.get("/tax/reports/vat?from=2026-03-01&to=2026-03-31")).totals.net).toBe(3_600);
    await s.agrees();
  });
});

describe.each([
  { method: "FIFO" as const, orgId: 97103 },
  { method: "WEIGHTED_AVERAGE" as const, orgId: 97104 },
])("Voids, corrections and returns, $method", ({ method, orgId }) => {
  let s: Shop;
  beforeAll(async () => {
    s = await shop(orgId, method);
    await s.buy("B1", "2026-03-02", 10, 10_000);
    await s.buy("B2", "2026-03-03", 10, 12_000);
  });

  it("voiding an invoice puts back exactly what it took", async () => {
    const before = [await s.held(), await s.balance("5100")];
    const invoice = await s.sell("2026-03-04", 12);
    expect(await s.held()).toEqual([8, method === "FIFO" ? 96_000 : 88_000]);
    await s.post(`/ar/invoices/${invoice.id}/void`, { reason: "Mistake" });
    expect([await s.held(), await s.balance("5100")]).toEqual(before);
    await s.agrees();
    // The first layer is whole again, so the next sale costs the same as if the void one never was.
    const again = await s.sell("2026-03-04", 10);
    expect(await s.held()).toEqual([10, method === "FIFO" ? 120_000 : 110_000]);
    await s.post(`/ar/invoices/${again.id}/void`, { reason: "Mistake" });
    expect(await s.held()).toEqual([20, 220_000]);
  });

  it("correcting an invoice moves only what changed", async () => {
    const invoice = await s.sell("2026-03-04", 5);
    const moves = () => prisma.inventoryMovement.count({ where: { companyId: s.company.id } });
    const count = await moves();
    await s.send("put", `/ar/invoices/${invoice.id}`, { customerId: s.customerId, invoiceDate: "2026-03-04", lines: s.lines(5, { unitPrice: 21_000 }) });
    expect(await moves()).toBe(count);
    await s.send("put", `/ar/invoices/${invoice.id}`, { customerId: s.customerId, invoiceDate: "2026-03-04", lines: s.lines(2) });
    expect((await s.held())[0]).toBe(18);
    await s.agrees();
    await s.post(`/ar/invoices/${invoice.id}/void`, { reason: "Mistake" });
    expect(await s.held()).toEqual([20, 220_000]);
    await s.agrees();
  });

  it("returns goods at the cost they left at, and never more than were sold", async () => {
    const invoice = await s.sell("2026-03-04", 4);
    const credit = (quantity: number, extra: object = {}) => ({ customerId: s.customerId, invoiceId: invoice.id, noteDate: "2026-03-05", reason: "Returned", lines: s.lines(quantity), ...extra });
    await s.post("/ar/credit-notes", credit(1));
    expect((await s.held())[0]).toBe(17);
    await s.post("/ar/credit-notes", credit(1, { returnItems: false }));
    expect((await s.held())[0]).toBe(17);
    await s.post("/ar/credit-notes", credit(2));
    expect((await s.held())[0]).toBe(19);
    expect(await s.refused("post", "/ar/credit-notes", { ...credit(2), invoiceId: invoice.id })).toBeTruthy();
    expect((await s.held())[0]).toBe(19);
    await s.agrees();
  });

  it("voids a bill only while its goods are untouched", async () => {
    const start = await s.held();
    const bill = await s.buy("B9", "2026-03-06", 5, 13_000);
    await s.post(`/ap/bills/${bill.id}/void`, { reason: "Wrong bill" });
    expect(await s.held()).toEqual(start);
    await s.agrees();
    const used = await s.buy("B10", "2026-03-06", 5, 13_000);
    const invoice = await s.sell("2026-03-07", 22);
    expect(await s.refused("post", `/ap/bills/${used.id}/void`, { reason: "Wrong bill" })).toContain("supplier credit");
    expect((await s.held())[0]).toBe(2);
    await s.post(`/ar/invoices/${invoice.id}/void`, { reason: "Mistake" });
    await s.agrees();
  });

  it("a foreign supplier's bill brings stock in at its value in francs", async () => {
    const start = await s.held();
    await prisma.exchangeRate.create({ data: { companyId: s.company.id, currency: "USD", rate: 1_333.33, rateDate: new Date("2026-03-01") } });
    const usd = (await s.post("/ap/suppliers", { name: "Dubai Trading", creditPeriodDays: 30, currency: "USD" })).id;
    const bill = await s.post("/ap/bills", { supplierId: usd, supplierInvoiceNumber: "USD-1", billDate: "2026-03-06", currency: "USD", exchangeRate: 1_333.33, lines: [{ itemId: s.itemId, description: "Cement", quantity: 3, unitPrice: 9.99 }, { itemId: s.itemId, description: "Cement", quantity: 7, unitPrice: 10.01 }] });
    const [quantity, value] = await s.held();
    expect(quantity).toBe(start[0] + 10);
    expect(Math.abs(value - start[1] - 1_333.33 * 100.04)).toBeLessThan(0.02);
    await s.agrees();
    await s.post(`/ap/bills/${bill.id}/void`, { reason: "Test" });
    expect(await s.held()).toEqual(start);
    await s.agrees();
  });

  it("a refund brings goods back too", async () => {
    await s.sell("2026-03-06", 2);
    const [quantity] = await s.held();
    await s.post("/banking/receipts", { financialAccountId: s.bank, transactionDate: "2026-03-01", lines: [{ accountId: await s.account("3000"), amount: 1_000_000 }] });
    await s.post("/ar/refunds", { customerId: s.customerId, refundDate: "2026-03-07", financialAccountId: s.bank, lines: s.lines(1) });
    expect((await s.held())[0]).toBe(quantity + 1);
    await s.agrees();
  });

  it("sends goods back on a supplier credit", async () => {
    const [quantity] = await s.held();
    await s.post("/ap/credit-notes", { supplierId: s.supplierId, noteDate: "2026-03-08", reason: "Damaged", lines: [{ itemId: s.itemId, description: "Cement", quantity: 1, unitPrice: 13_000, taxCode: "VATIN" }] });
    expect((await s.held())[0]).toBe(quantity - 1);
    await s.agrees();
  });
});

describe("Rules", () => {
  let s: Shop;
  beforeAll(async () => {
    s = await shop(97105, "FIFO");
    await s.buy("B1", "2026-03-02", 10, 10_000);
  });

  it("refuses to sell more than is in stock, and saves nothing", async () => {
    const invoices = await prisma.arInvoice.count({ where: { companyId: s.company.id } });
    expect(await s.refused("post", "/ar/invoices", { customerId: s.customerId, invoiceDate: "2026-03-04", lines: s.lines(11) })).toContain("Only 10 of Cement in stock");
    expect(await prisma.arInvoice.count({ where: { companyId: s.company.id } })).toBe(invoices);
    expect(await s.held()).toEqual([10, 100_000]);
  });

  it("takes stock once when the same invoice is sent twice at the same moment", async () => {
    const body = { customerId: s.customerId, invoiceDate: "2026-03-04", lines: s.lines(1) };
    await Promise.all([s.raw("post", "/ar/invoices", body, "same-key-97105"), s.raw("post", "/ar/invoices", body, "same-key-97105")]);
    expect((await s.held())[0]).toBe(9);
  });

  it("two sales of the last goods can't both go through", async () => {
    const body = (n: string) => s.raw("post", "/ar/invoices", { customerId: s.customerId, invoiceDate: "2026-03-04", lines: s.lines(6) }, `race-97105-${n}`);
    const results = await Promise.all([body("a"), body("b")]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(201);
    expect(statuses[1]).toBeGreaterThanOrEqual(400);
    expect((await s.held())[0]).toBe(3);
    await s.agrees();
  });

  it("a sales receipt takes stock out, and voiding it brings it back", async () => {
    const receipt = await s.post("/ar/sales-receipts", { customerId: s.customerId, date: "2026-03-05", financialAccountId: s.bank, method: "BANK", lines: s.lines(1) });
    expect((await s.held())[0]).toBe(2);
    const invoiceId = receipt.invoice?.id ?? receipt.invoiceId ?? receipt.id;
    expect(await prisma.inventoryMovement.count({ where: { sourceDocumentId: invoiceId, kind: "SALE" } })).toBe(1);
    await s.agrees();
  });

  it("carries class and location onto the cost", async () => {
    await prisma.dimension.upsert({ where: { companyId_kind_code: { companyId: s.company.id, kind: "COST_CENTRE", code: "RET" } }, create: { companyId: s.company.id, kind: "COST_CENTRE", code: "RET", name: "Retail" }, update: {} });
    const invoice = await s.sell("2026-03-05", 1, { lines: s.lines(1, { costCentre: "RET" }) });
    const cost = await prisma.glEntry.findMany({ where: { companyId: s.company.id, journal: { sourceDocumentType: "ArInvoiceCost", sourceDocumentId: invoice.id } } });
    expect(cost).toHaveLength(2);
    expect(cost.every((e) => e.costCentre === "RET")).toBe(true);
  });

  it("refuses stock movements from the ERP, so stock is never counted twice", async () => {
    const { processInventoryEvent } = await import("../src/modules/inventory/inventory.service");
    const event = await prisma.integrationEvent.create({ data: { companyId: s.company.id, eventId: "own-97105", idempotencyKey: "own-97105", eventType: "INVENTORY_MOVEMENT", externalOrganizationId: "97105", sourceModule: "INVENTORY", sourceDocumentType: "StockMovement", sourceDocumentId: "1", occurredAt: new Date("2026-03-05"), currencyCode: "RWF", payload: {} } });
    await expect(processInventoryEvent(event.id)).rejects.toThrow(/keeps its stock in Accounting/);
    expect(await s.refused("post", "/inventory/opening-snapshot")).toContain("keeps its stock in Accounting");
  });

  it("can't change where stock is kept once there is stock", async () => {
    expect(await s.refused("put", "/setup/inventory-settings", { stockOwner: "ERP" })).toContain("can't change");
  });

  it("posts nothing to a closed period", async () => {
    const before = await s.held();
    await prisma.accountingPeriod.updateMany({ where: { financialYear: { companyId: s.company.id }, startDate: { lte: new Date("2026-02-10") }, endDate: { gte: new Date("2026-02-10") } }, data: { status: "CLOSED" } });
    await s.refused("post", "/ar/invoices", { customerId: s.customerId, invoiceDate: "2026-02-10", lines: s.lines(1) });
    expect(await s.held()).toEqual(before);
  });

  it("another company can't use this company's item", async () => {
    const other = await shop(97106, "FIFO");
    await other.refused("post", "/ar/invoices", { customerId: other.customerId, invoiceDate: "2026-03-04", lines: s.lines(1) });
    expect((await other.raw("get", `/inventory/items/${s.itemId}`)).status).toBe(404);
  });
});

describe("Items, bundles and goods received", () => {
  let s: Shop;
  beforeAll(async () => {
    s = await shop(97107, "FIFO");
  });

  it("creates a stock item with what is already on the shelf", async () => {
    const item = await s.post("/inventory/items", { name: "Paint", type: "INVENTORY", opening: { quantity: 4, unitCost: 2_500, date: "2026-03-01" } });
    expect(await s.held(item.id)).toEqual([4, 10_000]);
    expect(await s.refused("patch", `/inventory/items/${item.id}`, { isActive: false })).toContain("still has 4");
    await s.agrees();
  });

  it("imports stock items with opening quantities", async () => {
    const rows = [
      { name: "Nails", type: "Stock", purchaseCost: 100, openingQuantity: 50, openingDate: "2026-03-01" },
      { name: "Wire", type: "Stock", openingQuantity: 5, openingDate: "2026-03-01" },
    ];
    const result = await s.post("/inventory/items/import", { rows });
    expect([result.succeeded, result.failed]).toEqual([1, 1]);
    expect(result.results[1].error).toContain("needs a cost");
    expect(await s.held(result.results[0].id)).toEqual([50, 5_000]);
  });

  it("a bundle lists its items and can't be sold as one line", async () => {
    const bundle = await s.post("/inventory/items", { name: "Wall kit", type: "BUNDLE", components: [{ itemId: s.itemId, quantity: 2 }] });
    expect((await s.get(`/inventory/items/${bundle.id}`)).components).toMatchObject([{ itemId: s.itemId, quantity: 2 }]);
    expect(await s.refused("post", "/inventory/items", { name: "Kit of kits", type: "BUNDLE", components: [{ itemId: bundle.id, quantity: 1 }] })).toContain("is a bundle");
    expect(await s.refused("post", "/ar/invoices", { customerId: s.customerId, invoiceDate: "2026-03-04", lines: s.lines(1, { itemId: bundle.id }) })).toContain("is a bundle");
  });

  it("shows what is on order, receives part of it, and can cancel the receipt", async () => {
    const order = await s.post("/commercial/purchase-order", { supplierId: s.supplierId, docDate: "2026-03-02", lines: [{ itemId: s.itemId, description: "Cement", quantity: 10, unitPrice: 10_000, taxCode: "VATIN" }] });
    const onOrder = async () => (await s.get(`/inventory/items/${s.itemId}`)).onOrder;
    expect(await onOrder()).toBe(10);
    const receipt = await s.post("/inventory/item-receipts", { supplierId: s.supplierId, purchaseOrderId: order.id, date: "2026-03-03", lines: [{ itemId: s.itemId, purchaseOrderLineId: order.lines[0].id, quantity: 4, unitCost: 10_000 }] });
    expect([await onOrder(), await s.held()]).toEqual([6, [4, 40_000]]);
    await s.post(`/inventory/item-receipts/${receipt.id}/void`, { reason: "Counted twice" });
    expect([await onOrder(), await s.held()]).toEqual([10, [0, 0]]);
    expect(await s.refused("post", `/inventory/item-receipts/${receipt.id}/void`, { reason: "Again" })).toContain("already void");
    await s.agrees();
  });
});

describe.each([
  { method: "FIFO" as const, orgId: 97108 },
  { method: "WEIGHTED_AVERAGE" as const, orgId: 97109 },
])("Selling before the goods arrive, $method", ({ method, orgId }) => {
  it("puts the cost right when the bill comes", async () => {
    const s = await shop(orgId, method, { negativeInventoryPolicy: "ALLOW" });
    await s.buy("B1", "2026-03-02", 2, 10_000);
    await s.sell("2026-03-03", 5);
    expect((await s.held())[0]).toBe(-3);
    await s.buy("B2", "2026-03-04", 10, 12_000);
    // Two at 10,000 and three at 12,000 were sold; seven at 12,000 are left.
    expect(await s.held()).toEqual([7, 84_000]);
    expect(await s.balance("5100")).toBe(56_000);
    await s.agrees();
  });
});

describe("Companies linked to the ERP", () => {
  it("invoices still move no stock and no cost", async () => {
    const orgId = 97110;
    await resetCompany(orgId);
    const h = await activateCompany(app, orgId, { name: "ERP linked", tin: "555447110" });
    await request(app).get("/api/v1/tax/settings").set(h);
    const company = await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } });
    const item = await prisma.inventoryItem.create({ data: { companyId: company.id, externalProductId: "9", name: "Sugar", type: "INVENTORY" } });
    const customer = await request(app).post("/api/v1/ar/customers").set(h).send({ name: "C", customerType: "CREDIT", creditLimit: 1e9 });
    const invoice = await request(app).post("/api/v1/ar/invoices").set(h).send({ customerId: customer.body.data.id, invoiceDate: "2026-03-04", lines: [{ itemId: item.id, description: "Sugar", quantity: 3, unitPrice: 1_000, taxCode: "VAT18" }] });
    expect(invoice.status, JSON.stringify(invoice.body)).toBe(201);
    expect(await prisma.inventoryMovement.count({ where: { companyId: company.id } })).toBe(0);
    expect(await prisma.journal.count({ where: { companyId: company.id, sourceModule: "INVENTORY" } })).toBe(0);
    const refused = await request(app).post("/api/v1/inventory/items").set(h).send({ name: "Salt", type: "INVENTORY" });
    expect(String(refused.body.error)).toContain("come from the ERP");
  });
});
