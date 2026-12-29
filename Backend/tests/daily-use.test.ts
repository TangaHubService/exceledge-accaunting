import ExcelJS from "exceljs";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { sentMail } from "../src/lib/mailer";
import { prisma } from "../src/lib/prisma";
import { invoiceLinkToken } from "../src/modules/ar/sales-settings.service";
import { glBalance } from "../src/modules/banking/banking.service";
import { runDueTemplates } from "../src/modules/books/recurring-templates.service";
import { deliverOutboundEmails } from "../src/modules/notifications/outbound-email.service";
import { invoiceUnbilled } from "../src/modules/workspace/auto-invoice.service";
import { activateCompany, authHeaders, resetCompany } from "./helpers";

const app = createApp();
const orgId = 95981;
const otherOrgId = 95982;
let admin: Record<string, string> = {};
let other: Record<string, string> = {};
let companyId = "";
const ids: Record<string, string> = {};

const send = (path: string, body: unknown, headers = admin) => request(app).post(`/api/v1${path}`).set(headers).send(body as object);
const get = (path: string, headers = admin) => request(app).get(`/api/v1${path}`).set(headers);
const settings = (section: string, values: Record<string, unknown>) => request(app).put(`/api/v1/workspace/records/settings/${section}`).set(admin).send({ values });
async function created(path: string, body: unknown, headers = admin) {
  const res = await send(path, body, headers);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
}
const line = (unitPrice: number, over: Record<string, unknown> = {}) => ({ description: "Work", quantity: 1, unitPrice, ...over });
const template = (kind: string, payload: unknown, over: Record<string, unknown> = {}) => ({ kind, name: `Every month ${kind}`, mode: "SCHEDULED", interval: "MONTHLY", every: 1, startDate: "2026-03-01", endDate: "2026-03-02", payload, ...over });

beforeAll(async () => {
  await resetCompany(orgId);
  await resetCompany(otherOrgId);
  admin = await activateCompany(app, orgId, { name: "Daily Co", tin: "959810001" });
  other = await activateCompany(app, otherOrgId, { name: "Daily Other", tin: "959820002" });
  companyId = (await prisma.company.findFirstOrThrow({ where: { externalErpOrganizationId: String(orgId) } })).id;
  ids.customer = (await created("/ar/customers", { name: "Mail Ltd", customerType: "CREDIT", creditLimit: 1e9, email: "ap@mail.test" })).id;
  ids.noMail = (await created("/ar/customers", { name: "No Mail Ltd", customerType: "CREDIT", creditLimit: 1e9 })).id;
  ids.supplier = (await created("/ap/suppliers", { name: "Landlord Ltd" })).id;
  ids.bank = (await created("/banking/accounts", { kind: "BANK", name: "BK Daily", openingBalance: 1_000_000, dateOpened: "2026-01-01" })).id;
  ids.cash = (await created("/banking/accounts", { kind: "CASH", name: "Till", openingBalance: 100_000, dateOpened: "2026-01-01" })).id;
  ids.bankGl = (await prisma.financialAccount.findUniqueOrThrow({ where: { id: ids.bank } })).glAccountId;
  ids.held = (await prisma.defaultPostingAccounts.findUniqueOrThrow({ where: { companyId } })).undepositedFundsId!;
  ids.expense = (await prisma.account.findFirstOrThrow({ where: { companyId, type: "EXPENSE", allowManualPost: true, systemProtected: false, children: { none: {} } } })).id;
});

describe("recurring transactions of every kind", () => {
  it("creates and posts each kind once, with its journal", async () => {
    const lines = [line(1000)];
    const kinds: Array<[string, unknown]> = [
      ["invoice", { customerId: ids.customer, dueInDays: 14, lines }],
      ["sales-receipt", { customerId: ids.customer, financialAccountId: ids.bank, method: "BANK", lines }],
      ["credit-note", { customerId: ids.customer, reason: "Monthly rebate", lines: [line(100)] }],
      ["delayed-charge", { customerId: ids.customer, lines }],
      ["bill", { supplierId: ids.supplier, dueInDays: 30, lines: [line(500, { accountId: ids.expense })] }],
      ["supplier-credit", { supplierId: ids.supplier, reason: "Discount", lines: [line(50, { accountId: ids.expense })] }],
      ["purchase-order", { supplierId: ids.supplier, lines: [line(700, { accountId: ids.expense })] }],
      ["cheque", { financialAccountId: ids.bank, method: "CHEQUE", lines: [{ accountId: ids.expense, amount: 300 }] }],
      ["bank-deposit", { financialAccountId: ids.bank, lines: [{ accountId: ids.expense, amount: 40 }] }],
      ["transfer", { fromAccountId: ids.bank, toAccountId: ids.cash, amount: 200 }],
      ["journal", { description: "Accrual", lines: [{ accountId: ids.expense, debit: 60, credit: 0 }, { accountId: ids.bankGl, debit: 0, credit: 60 }] }],
    ];
    const before = await prisma.journal.count({ where: { companyId, status: "POSTED" } });
    for (const [kind, payload] of kinds) await created("/recurring", template(kind, payload));
    expect(await runDueTemplates(companyId, new Date("2026-03-05T08:00:00Z"))).toEqual({ created: kinds.length, failed: 0 });
    expect(await runDueTemplates(companyId, new Date("2026-03-05T08:00:00Z"))).toEqual({ created: 0, failed: 0 });
    // The delayed charge and the order post nothing; the sales receipt posts two journals.
    expect((await prisma.journal.count({ where: { companyId, status: "POSTED" } })) - before).toBe(kinds.length - 2 + 1);
    expect(await prisma.commercialDocument.count({ where: { companyId } })).toBe(2);
    // -1000 receipt is +1000: 1,000,000 + 1000 - 300 + 40 - 200 - 60
    expect(await glBalance(companyId, ids.bankGl)).toBe(1_000_480);
  });

  it("refuses payloads that could never post, other companies' accounts, and people who may not post", async () => {
    expect((await send("/recurring", template("journal", { lines: [{ accountId: ids.expense, debit: 5, credit: 0 }, { accountId: ids.bankGl, debit: 0, credit: 4 }] }))).body.error).toContain("equal");
    expect((await send("/recurring", template("refund-receipt", {}))).status).toBe(400);
    expect((await send("/recurring", template("transfer", { fromAccountId: ids.bank, toAccountId: ids.cash, amount: 5 }), other)).status).toBe(400);
    expect((await send("/recurring", template("bill", { supplierId: ids.supplier, lines: [line(5)] }, { autoSend: true }))).status).toBe(400);
    expect((await send("/recurring", template("journal", {}), authHeaders(orgId, "SELLER"))).status).toBe(403);
  });

  it("emails a recurring invoice, and keeps a failed email in sight until it is sent again", async () => {
    await created("/recurring", template("invoice", { customerId: ids.customer, lines: [line(111)] }, { name: "Mailed", autoSend: true, startDate: "2026-04-01", endDate: "2026-04-02" }));
    await created("/recurring", template("invoice", { customerId: ids.noMail, lines: [line(222)] }, { name: "Not mailed", autoSend: true, startDate: "2026-04-01", endDate: "2026-04-02" }));
    await runDueTemplates(companyId, new Date("2026-04-02T08:00:00Z"));
    expect(await prisma.outboundEmail.count({ where: { companyId, status: "PENDING" } })).toBe(2);
    const count = sentMail.length;
    await deliverOutboundEmails(new Date(Date.now() + 1000));
    expect(sentMail.slice(count).filter((m) => m.to === "ap@mail.test")).toHaveLength(1);
    const list = (await get("/emails")).body.data;
    expect(list.counts).toMatchObject({ SENT: 1, FAILED: 1 });
    const failed = list.rows.find((r: { status: string }) => r.status === "FAILED");
    expect(failed.lastError).toContain("no email address");
    expect(await prisma.notification.count({ where: { companyId, entityType: "OutboundEmail" } })).toBe(1);
    expect((await send(`/emails/${failed.id}/resend`, { to: "new@mail.test" }, other)).status).toBe(404);
    expect((await send(`/emails/${failed.id}/resend`, { to: "nonsense" })).status).toBe(400);
    expect((await send(`/emails/${failed.id}/resend`, { to: "new@mail.test" })).status).toBe(200);
    await deliverOutboundEmails(new Date(Date.now() + 1000));
    expect(sentMail.at(-1)!.to).toBe("new@mail.test");
    expect((await send(`/emails/${failed.id}/resend`, {})).status).toBe(409);
  });
});

describe("viewed invoices", () => {
  it("records when the customer opens the link, without touching the invoice's edit stamp", async () => {
    const inv = await created("/ar/invoices", { customerId: ids.customer, invoiceDate: "2026-05-01", lines: [line(10)] });
    const before = await prisma.arInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(before.firstViewedAt).toBeNull();
    expect((await request(app).get(`/api/v1/public/invoices/${invoiceLinkToken(inv.id)}x.pdf`)).status).toBe(404);
    for (let i = 0; i < 2; i++) expect((await request(app).get(`/api/v1/public/invoices/${invoiceLinkToken(inv.id)}.pdf`)).status).toBe(200);
    const after = await prisma.arInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    expect(after.viewCount).toBe(2);
    expect(after.lastViewedAt!.getTime()).toBeGreaterThanOrEqual(after.firstViewedAt!.getTime());
    expect(after.updatedAt).toEqual(before.updatedAt);
  });
});

describe("undeposited funds", () => {
  it("holds payments, banks several as one amount, and undoes in the right order", async () => {
    const start = { bank: await glBalance(companyId, ids.bankGl), held: await glBalance(companyId, ids.held) };
    const pay = (amount: number, over = {}) => ({ customerId: ids.customer, receiptDate: "2026-06-01", method: "CASH", amount, holdForDeposit: true, ...over });
    const a = await created("/ar/receipts", pay(700));
    const b = await created("/ar/receipts", pay(300));
    const sale = await created("/ar/sales-receipts", { customerId: ids.customer, date: "2026-06-01", method: "CASH", holdForDeposit: true, lines: [line(50)] });
    expect(await glBalance(companyId, ids.held)).toBe(start.held + 1050);
    expect((await get("/banking/undeposited")).body.data).toHaveLength(3);
    expect((await get("/banking/undeposited", other)).body.data).toHaveLength(0);

    const deposit = (receiptIds: string[], over = {}) => send("/banking/receipts", { financialAccountId: ids.bank, transactionDate: "2026-06-02", receiptIds, ...over });
    expect((await deposit([a.id], { transactionDate: "2026-05-30" })).body.error).toContain("after the deposit date");
    expect((await deposit([a.id, a.id])).status).toBe(400);
    const saved = await deposit([a.id, b.id], { lines: [{ accountId: ids.expense, amount: 25 }] });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body.data.amount).toBe(1025);
    expect(await glBalance(companyId, ids.held)).toBe(start.held + 50);
    expect(await glBalance(companyId, ids.bankGl)).toBe(start.bank + 1025);
    const bankLines = await prisma.glEntry.findMany({ where: { companyId, accountId: ids.bankGl, journalId: saved.body.data.journalId } });
    expect(bankLines).toHaveLength(1);

    expect((await deposit([a.id])).body.error).toContain("already banked");
    expect((await send(`/ar/receipts/${a.id}/reverse`, {})).body.error).toContain(saved.body.data.number);
    expect((await send(`/banking/transactions/${saved.body.data.id}/reverse`, { reason: "Wrong account", reversalDate: "2026-06-03" })).status).toBe(200);
    expect((await get("/banking/undeposited")).body.data).toHaveLength(3);
    expect((await send(`/ar/receipts/${a.id}/reverse`, {})).status).toBe(200);
    expect(await glBalance(companyId, ids.held)).toBe(start.held + 350);
    expect(await glBalance(companyId, ids.bankGl)).toBe(start.bank);
    expect(sale.receipt.heldForDeposit).toBe(true);
  });

  it("takes each payment into one deposit only when two are saved together", async () => {
    const r = await created("/ar/receipts", { customerId: ids.customer, receiptDate: "2026-06-01", method: "CASH", amount: 90, holdForDeposit: true });
    const both = await Promise.all([1, 2].map(() => send("/banking/receipts", { financialAccountId: ids.bank, transactionDate: "2026-06-02", receiptIds: [r.id] })));
    expect(both.map((x) => x.status).sort()).toEqual([201, 400]);
  });
});

describe("supplier credits on new bills", () => {
  const bill = (amount: number, date = "2026-07-02") => ({ supplierId: ids.supplier, billDate: date, lines: [line(amount, { accountId: ids.expense })] });
  it("does nothing until turned on, then uses the oldest credit first and never more than the bill", async () => {
    const s = (await created("/ap/suppliers", { name: "Credit Giver" })).id;
    const credit = (gross: number, noteDate: string) => created("/ap/credit-notes", { supplierId: s, noteDate, reason: "Return", lines: [line(gross, { accountId: ids.expense })] });
    const first = await credit(100, "2026-07-01");
    const second = await credit(500, "2026-07-01");
    const plain = await created("/ap/bills", { ...bill(80), supplierId: s });
    expect(Number((await prisma.apBill.findUniqueOrThrow({ where: { id: plain.id } })).amountCredited)).toBe(0);
    expect((await settings("adv-automation", { autoPay: true })).status).toBe(200);
    const b = await created("/ap/bills", { ...bill(250), supplierId: s });
    expect(Number((await prisma.apBill.findUniqueOrThrow({ where: { id: b.id } })).amountCredited)).toBe(250);
    expect(Number((await prisma.apCreditNote.findUniqueOrThrow({ where: { id: first.id } })).unapplied)).toBe(0);
    expect(Number((await prisma.apCreditNote.findUniqueOrThrow({ where: { id: second.id } })).unapplied)).toBe(350);
    const scan = (await get("/books/integrity")).body.data;
    expect(JSON.stringify(scan ?? {})).not.toContain('"severity":"ERROR"');
    await settings("adv-automation", { autoPay: false });
  });

  it("offers the last bill's lines only when pre-filling is on", async () => {
    await created("/ap/bills", bill(333, "2026-07-20"));
    expect((await get(`/ap/suppliers/${ids.supplier}/last-bill`)).body.data).toBeNull();
    await settings("adv-automation", { prefill: true });
    expect((await get(`/ap/suppliers/${ids.supplier}/last-bill`)).body.data.lines).toMatchObject([{ accountId: ids.expense, net: 333 }]);
    expect((await get(`/ap/suppliers/${ids.supplier}/last-bill`, other)).status).toBe(404);
  });
});

describe("unbilled time invoiced by itself", () => {
  const MONDAY = new Date("2026-08-03T05:00:00Z");
  it("waits for the chosen day, invoices once, and never guesses a tax code", async () => {
    await settings("time-sheet", { billable: true, service: true });
    const time = (over: Record<string, unknown> = {}) => prisma.timeActivity.create({ data: { companyId, activityDate: new Date("2026-07-30T12:00:00Z"), personName: "Aline", customerId: ids.customer, durationMinutes: 90, billable: true, hourlyRate: 1000, ...over } as never });
    await time();
    expect((await invoiceUnbilled(companyId, MONDAY)).invoices).toBe(0);
    await settings("adv-automation", { unbilled: "Every Monday" });
    expect((await invoiceUnbilled(companyId, new Date("2026-08-04T05:00:00Z"))).invoices).toBe(0);

    await prisma.taxSettings.upsert({ where: { companyId }, create: { companyId, vatRegistered: true }, update: { vatRegistered: true } });
    const vat = await invoiceUnbilled(companyId, MONDAY);
    expect(vat.invoices).toBe(0);
    expect(vat.skipped[0]).toContain("tax code");
    await prisma.taxSettings.update({ where: { companyId }, data: { vatRegistered: false } });

    expect(await invoiceUnbilled(companyId, MONDAY)).toEqual({ invoices: 1, skipped: [] });
    expect((await invoiceUnbilled(companyId, MONDAY)).invoices).toBe(0);
    const inv = await prisma.arInvoice.findFirstOrThrow({ where: { companyId, invoiceDate: new Date("2026-08-03T00:00:00Z") } });
    expect(Number(inv.gross)).toBe(1500);
    await settings("adv-automation", { unbilled: "Off" });
  });
});

describe("Excel bank statements and number warnings", () => {
  async function workbook(rows: unknown[][]) {
    const book = new ExcelJS.Workbook();
    book.addWorksheet("Notes");
    book.addWorksheet("Statement").addRows(rows);
    return Buffer.from(await book.xlsx.writeBuffer()).toString("base64");
  }
  it("imports an Excel statement and skips lines it already has", async () => {
    const content = await workbook([["Date", "Description", "Reference", "Amount"], [new Date("2026-09-02T00:00:00Z"), "Rent, September", "X1", -500.5], ["03/09/2026", "Customer", "X2", { formula: "100+23", result: 123 }]]);
    const file = { fileName: "sept.xlsx", content, encoding: "base64" };
    const preview = await send(`/banking/accounts/${ids.bank}/statements/preview`, file);
    expect(preview.body.data.lines, JSON.stringify(preview.body)).toMatchObject([{ transactionDate: "2026-09-02", amount: -500.5, description: "Rent, September" }, { transactionDate: "2026-09-03", amount: 123 }]);
    expect((await send(`/banking/accounts/${ids.bank}/statements`, file)).status).toBe(201);
    expect((await send(`/banking/accounts/${ids.bank}/statements/preview`, file)).body.data.counts).toMatchObject({ new: 0, duplicate: 2 });
    expect((await send(`/banking/accounts/${ids.bank}/statements/preview`, { ...file, content: Buffer.from("not a workbook").toString("base64") })).body.error).toContain("isn't a readable Excel");
  });

  it("refuses a used cheque number unless the company allows it, and warns about a used journal number once", async () => {
    const cheque = { financialAccountId: ids.bank, transactionDate: "2026-09-05", chequeNumber: "000123", lines: [{ accountId: ids.expense, amount: 5 }] };
    await created("/banking/payments", cheque);
    expect((await send("/banking/payments", cheque)).body.error).toContain("already used");
    await settings("adv-other", { cheque: false, journal: true });
    await created("/banking/payments", cheque);
    const journal = { journalDate: "2026-09-05", referenceNumber: "JE-7", description: "x", lines: [{ accountId: ids.expense, debit: 5, credit: 0 }, { accountId: ids.bankGl, debit: 0, credit: 5 }] };
    await created("/journals", journal);
    const again = await send("/journals", journal);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("DUPLICATE_NUMBER");
    await created("/journals", { ...journal, allowDuplicateNumber: true });
  });
});
