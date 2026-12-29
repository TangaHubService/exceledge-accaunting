/** Opens and restarts the practice company. Its example records go through the same services as real ones. */
import { type Actor, HttpError } from "../../lib/http";
import { inTransaction, lockForTransaction, prisma } from "../../lib/prisma";
import { isPracticeId, practiceIdFor, retiredPracticeId } from "../../lib/practice";
import { createBill, createPayment, createSupplier } from "../ap/ap.service";
import { createCustomer, createInvoice, createReceipt } from "../ar/ar.service";
import { writeAudit } from "../audit/audit.service";
import { createFinancialAccount, depositMoney } from "../banking/banking.service";
import { createItem } from "../inventory/items.service";
import { startCompany, useRecommendedSetup } from "../setup/setup.service";

type Person = Actor & { erpUserId: number };

async function practiceOf(companyId: string) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  // Asked from inside the practice company: it is its own.
  const externalId = isPracticeId(company.externalErpOrganizationId) ? company.externalErpOrganizationId : practiceIdFor(company.externalErpOrganizationId);
  return { externalId, inside: externalId === company.externalErpOrganizationId, practice: await prisma.company.findUnique({ where: { externalErpOrganizationId: externalId }, select: { id: true, createdAt: true } }) };
}

export async function practiceStatus(companyId: string) {
  const { practice, inside } = await practiceOf(companyId);
  return { exists: Boolean(practice), inside, openedAt: practice?.createdAt ?? null };
}

/** Opens the practice company, or with `restart` puts a fresh one in its place. */
export async function openPractice(companyId: string, options: { restart: boolean }, actor: Person) {
  const { externalId, inside } = await practiceOf(companyId);
  if (inside) throw new HttpError(409, "Go back to your real company first");
  const made = await inTransaction(async () => {
    await lockForTransaction(`practice:${externalId}`);
    const existing = await prisma.company.findUnique({ where: { externalErpOrganizationId: externalId } });
    if (existing && !options.restart) return { id: existing.id, isNew: false };
    // Posted entries can't be deleted, so the old practice books are set aside rather than wiped.
    if (existing) {
      await prisma.company.update({ where: { id: existing.id }, data: { externalErpOrganizationId: retiredPracticeId(existing.id), isActive: false } });
      await prisma.apiCredential.updateMany({ where: { companyId: existing.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await prisma.webhookEndpoint.updateMany({ where: { companyId: existing.id }, data: { isActive: false } });
    }
    const company = await prisma.company.create({ data: { externalErpOrganizationId: externalId, name: "Practice company", activation: { create: {} } } });
    await fill(company.id, actor);
    await writeAudit({ companyId, erpUserId: actor.erpUserId, erpRole: actor.erpRole, action: existing ? "RESTART_PRACTICE" : "OPEN_PRACTICE", entityType: "Company", entityId: company.id, ...actor.meta });
    return { id: company.id, isNew: true };
  });
  return { created: made.isNew };
}

async function fill(companyId: string, actor: Person) {
  const year = new Date().getUTCFullYear();
  await startCompany(companyId, { registeredName: "Practice company" }, actor);
  await useRecommendedSetup(companyId, { taxIdentificationNumber: "999999999", booksStart: `${year - 1}-01-01` }, actor);
  /** A day before today, always inside the open books. */
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const owner = await prisma.account.findFirstOrThrow({ where: { companyId, code: "3000" } });
  const bank = await createFinancialAccount(companyId, { kind: "BANK", name: "Practice bank", dateOpened: ago(60), currency: "RWF" }, actor);
  await createFinancialAccount(companyId, { kind: "MOBILE_MONEY", name: "Practice mobile money", dateOpened: ago(60), currency: "RWF" }, actor);
  await depositMoney(companyId, { financialAccountId: bank.id, transactionDate: ago(60), description: "Money put in by the owner", lines: [{ accountId: owner.id, amount: 5_000_000 }] }, actor);

  const cement = await createItem(companyId, { name: "Cement, 50 kg bag", type: "INVENTORY", sku: "CEM-50", salesPrice: 20_000, purchaseCost: 10_000, reorderPoint: 5 }, actor);
  const delivery = await createItem(companyId, { name: "Delivery", type: "SERVICE", salesPrice: 15_000 }, actor);
  const supplier = await createSupplier(companyId, { name: "Example Cement Supplier" }, actor);
  const hotel = await createCustomer(companyId, { name: "Example Hotel", customerType: "CREDIT", creditLimit: 10_000_000 }, actor);
  const school = await createCustomer(companyId, { name: "Example School", customerType: "CREDIT", creditLimit: 10_000_000 }, actor);

  const bill = await createBill(companyId, { supplierId: supplier.id, supplierInvoiceNumber: "S-001", billDate: ago(45), dueDate: ago(15), lines: [{ itemId: cement.id, description: cement.name, quantity: 40, unitPrice: 10_000, taxCode: "VATIN" }] }, actor);
  await createPayment(companyId, { supplierId: supplier.id, paymentDate: ago(20), method: "BANK", financialAccountId: bank.id, amount: 200_000, allocations: [{ billId: bill.id, amount: 200_000 }] }, actor);
  const sale = (customerId: string, days: number, due: number, quantity: number) =>
    createInvoice(companyId, { customerId, invoiceDate: ago(days), dueDate: ago(due), lines: [{ itemId: cement.id, description: cement.name, quantity, unitPrice: 20_000, taxCode: "VAT18" }, { itemId: delivery.id, description: delivery.name, quantity: 1, unitPrice: 15_000, taxCode: "VAT18" }] }, actor);
  const paid = await sale(hotel.id, 40, 10, 12);
  await sale(school.id, 35, 5, 6);
  await sale(hotel.id, 3, -27, 4);
  await createReceipt(companyId, { customerId: hotel.id, receiptDate: ago(8), method: "BANK", financialAccountId: bank.id, amount: 200_000, allocations: [{ invoiceId: paid.id, amount: 200_000 }] }, actor);
}
