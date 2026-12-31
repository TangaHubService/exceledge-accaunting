import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { activateCompany, resetCompany } from "./helpers";

/** Fixes from the QA report of 31 December 2026. */
const app = createApp();
const orgId = 97093;
let h: Record<string, string>;
let companyId = "";
let bank = "";
let customerId = "";
const raw = (method: "get" | "post" | "patch", url: string, body?: object) => request(app)[method](`/api/v1${url}`).set(h).send(body);
const send = async (method: "get" | "post", url: string, body?: object) => {
  const res = await raw(method, url, body);
  expect(res.status, `${url}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body.data;
};
const post = (url: string, body: object = {}) => send("post", url, body);
const get = (url: string) => send("get", url);
const account = async (code: string) => (await prisma.account.findFirstOrThrow({ where: { companyId, code } })).id;

beforeAll(async () => {
  await prisma.$connect();
  await resetCompany(orgId);
  h = await activateCompany(app, orgId, { name: "QA Fixes", tin: "555444971" });
  await get("/tax/settings");
  companyId = (await prisma.company.findUniqueOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
  bank = (await post("/banking/accounts", { kind: "BANK", name: "QA Bank", dateOpened: "2026-03-01" })).id;
  customerId = (await post("/ar/customers", { name: "QA Customer", customerType: "CREDIT", creditLimit: 100_000 })).id;
  await post("/banking/receipts", { financialAccountId: bank, transactionDate: "2026-03-01", lines: [{ accountId: await account("3000"), amount: 220_110 }] });
  await post("/banking/payments", { financialAccountId: bank, transactionDate: "2026-03-02", partyName: "Landlord", lines: [{ accountId: await account("6100"), amount: 7_000 }] });
});

describe("invoicing over a credit limit", () => {
  const invoice = (extra: object = {}) => ({ customerId, invoiceDate: "2026-03-04", lines: [{ description: "Consulting", quantity: 2, unitPrice: 100_000, taxCode: "VAT18" }], ...extra });

  it("says why it is refused, and goes through when approved by someone allowed to", async () => {
    const refused = await raw("post", "/ar/invoices", invoice());
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/Credit limit exceeded: the limit is 100000/);
    const approved = await post("/ar/invoices", invoice({ creditOverride: true }));
    expect(Number(approved.gross)).toBe(236_000);
    const journal = await prisma.journal.findUniqueOrThrow({ where: { id: approved.journalId } });
    expect(journal.description).toBe(`Invoice ${approved.invoiceNumber} · QA Customer`);
  });

  it("refuses a negative credit limit and a phone number made of letters", async () => {
    expect((await raw("post", "/ar/customers", { name: "Negative", creditLimit: -500 })).status).toBe(400);
    const phone = await raw("post", "/ar/customers", { name: "Phone", telephone: "abc" });
    expect(phone.status).toBe(400);
    expect(phone.body.error).toMatch(/phone number/);
  });
});

describe("VAT return", () => {
  it("shows the value behind the VAT by rate, and explains every franc of ledger VAT", async () => {
    await post("/ar/invoices", { customerId, invoiceDate: "2026-03-05", creditOverride: true, lines: [{ description: "Export", quantity: 1, unitPrice: 40_000, taxCode: "VAT0" }] });
    const vat = await get("/tax/reports/vat?from=2026-03-01&to=2026-03-31");
    const sales = vat.taxable.filter((t: { side: string }) => t.side === "SALE");
    expect(sales).toEqual([
      { side: "SALE", label: "Standard rated 18%", rate: 18, taxable: 200_000, vat: 36_000 },
      { side: "SALE", label: "Zero rated", rate: 0, taxable: 40_000, vat: 0 },
    ]);
    expect(vat.taxable.reduce((s: number, t: { vat: number }) => s + t.vat, 0)).toBe(vat.totals.output + vat.totals.input);
  });
});

describe("cash on Home", () => {
  it("adds up every account that holds cash, set up under Banking or not", async () => {
    await post("/banking/receipts", { financialAccountId: bank, transactionDate: "2026-03-03", lines: [{ accountId: await account("3000"), amount: 1_000 }] });
    // Money posted straight to Cash on hand and the default Bank account, neither set up under Banking.
    await post("/journals", { journalDate: "2026-03-03", description: "Float", postImmediately: true, lines: [{ accountId: await account("1100"), debit: 5_000, credit: 0 }, { accountId: await account("1110"), debit: 0, credit: 5_000 }] });
    const held = await get("/banking/cash-held");
    const trialBalance = await prisma.glEntry.aggregate({ where: { companyId, account: { isCashAccount: true } }, _sum: { debit: true, credit: true } });
    expect(held.total).toBe(Number(trialBalance._sum.debit) - Number(trialBalance._sum.credit));
    expect(held.rows.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(["1100", "1110", "1111"]));
    expect(held.total).toBe(214_110);
  });
});

describe("reconciling without a statement", () => {
  it("finishes once the cleared entries are ticked, and a tick can be taken back", async () => {
    const rec = await post("/banking/reconciliations", { financialAccountId: bank, statementDate: "2026-03-31", statementBalance: 214_110 });
    expect(rec.ready).toBe(false);
    const workspace = await get(`/banking/accounts/${bank}/matching?until=2026-03-31`);
    const entryIds = workspace.entries.map((e: { id: string }) => e.id);
    await post(`/banking/accounts/${bank}/cleared`, { entryIds });
    expect((await raw("post", `/banking/accounts/${bank}/cleared`, { entryIds })).status).toBe(400);

    const matched = (await get(`/banking/accounts/${bank}/matching`)).matches;
    expect(matched.every((m: { method: string }) => m.method === "CLEARED")).toBe(true);
    expect((await request(app).delete(`/api/v1/banking/matches/${matched[0].id}`).set(h)).status).toBe(200);
    expect((await get(`/banking/reconciliations/${rec.id}`)).ready).toBe(false);
    await post(`/banking/accounts/${bank}/cleared`, { entryIds: matched[0].entries.map((e: { id: string }) => e.id) });

    const ready = await get(`/banking/reconciliations/${rec.id}`);
    expect(ready.summary.difference).toBe(0);
    expect(ready.ready).toBe(true);
    const done = await post(`/banking/reconciliations/${rec.id}/complete`);
    expect(done.status).toBe("COMPLETED");
  });
});
