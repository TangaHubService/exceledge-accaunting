import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { activateCompany, resetCompany } from "./helpers";

const app = createApp();
const org = 96985;
let h: Record<string, string>;
const post = async (url: string, body: unknown) => {
  const r = await request(app).post(`/api/v1${url}`).set(h).send(body as object);
  expect(r.body.error, url).toBeUndefined();
  return r.body.data;
};
const line = { description: "Work", quantity: 1, unitPrice: 1000 };

beforeAll(async () => {
  await resetCompany(org);
  h = await activateCompany(app, org, { name: "Year Ltd", tin: "555444985" });
  await post("/setup/financial-years", { name: "FY 2027", startDate: "2027-01-01", endDate: "2027-12-31", periodFrequency: "MONTHLY", isCurrent: false });
});

describe("the year in a document number is the document's own year", () => {
  it("holds for documents on both sides of the year end, whatever today is", async () => {
    const customerId = (await post("/ar/customers", { name: "Hotel", customerType: "CREDIT", creditLimit: 1e9 })).id;
    const supplierId = (await post("/ap/suppliers", { name: "Hardware" })).id;
    for (const year of [2026, 2027]) {
      const inv = await post("/ar/invoices", { customerId, invoiceDate: `${year}-01-10`, lines: [line] });
      expect(inv.invoiceNumber).toMatch(new RegExp(`^INV-${year}-`));
      const bill = await post("/ap/bills", { supplierId, billDate: `${year}-01-10`, lines: [line] });
      expect(bill.billNumber).toMatch(new RegExp(`^BILL-${year}-`));
      const note = await post("/ar/credit-notes", { customerId, noteDate: `${year}-01-11`, reason: "Returned", lines: [line] });
      expect(note.creditNoteNumber).toMatch(new RegExp(`^CN-${year}-`));
    }
    const numbers = await prisma.arInvoice.findMany({ where: { customerId }, select: { invoiceNumber: true } });
    expect(new Set(numbers.map((n) => n.invoiceNumber)).size).toBe(numbers.length);
  });
});
