/** Invoices unbilled time and costs on the day the company chose in Advanced settings, one invoice per customer. */
import { advancedPrefs } from "../../lib/company-settings";
import type { Actor } from "../../lib/http";
import { inTransaction, prisma } from "../../lib/prisma";
import { unbilledCosts } from "../ap/expense-settings.service";
import { createInvoice } from "../ar/ar.service";
import { functionalCurrencyOf } from "../../lib/documents";
import { notify } from "../notifications/notification.service";
import { unbilledTime } from "./time-billing.service";

const SYSTEM: Actor = { erpUserId: 0, erpRole: "SYSTEM" };
const MAX_LINES = 200;

const isDue = (when: string, now: Date) => (when === "Every Monday" ? now.getUTCDay() === 1 : when === "First day of the month" ? now.getUTCDate() === 1 : false);

export async function invoiceUnbilled(companyId: string, now = new Date()) {
  const out = { invoices: 0, skipped: [] as string[] };
  if (!isDue((await advancedPrefs(companyId)).autoInvoice, now)) return out;
  const day = now.toISOString().slice(0, 10);
  const [time, costs, functional] = await Promise.all([
    prisma.timeActivity.findMany({ where: { companyId, billable: true, billedInvoiceId: null, customerId: { not: null } }, distinct: ["customerId"], select: { customerId: true } }),
    prisma.apBillLine.findMany({ where: { billable: true, billedInvoiceId: null, customerId: { not: null }, bill: { companyId, status: "POSTED" } }, distinct: ["customerId"], select: { customerId: true } }),
    functionalCurrencyOf(companyId),
  ]);
  const customers = await prisma.customer.findMany({ where: { companyId, id: { in: [...new Set([...time, ...costs].map((r) => r.customerId!))] } }, orderBy: { name: "asc" } });
  // Never guess a tax code: a VAT business has to choose one for costs and time that carry none.
  const vat = Boolean((await prisma.taxSettings.findUnique({ where: { companyId }, select: { vatRegistered: true } }))?.vatRegistered);
  const numbers: string[] = [];
  for (const customer of customers) {
    try {
      if (customer.status !== "ACTIVE") throw new Error("the customer is inactive");
      if (customer.currency.toUpperCase() !== functional.toUpperCase()) throw new Error(`the customer is billed in ${customer.currency}; make this invoice by hand so you can set the prices`);
      const time = (await unbilledTime(companyId, customer.id)).filter((t) => t.amount > 0 && t.date <= day);
      const costs = await unbilledCosts(companyId, customer.id);
      const needsTax = vat && !customer.taxExempt;
      const ready = [
        ...time.filter((t) => !needsTax || t.itemId).map((t) => ({ description: t.description, quantity: t.hours, unitPrice: t.hourlyRate, itemId: t.itemId, taxCode: t.taxCode, timeActivityId: t.timeActivityId })),
        ...(needsTax ? [] : costs).map((c) => ({ description: `${c.description} (${c.supplierName}, bill ${c.billNumber})`.slice(0, 500), quantity: 1, unitPrice: c.amountFunctional, billableLineId: c.lineId })),
      ];
      const left = time.length + costs.length - ready.length;
      if (left) out.skipped.push(`${customer.name}: ${left} item${left === 1 ? " needs" : "s need"} a tax code, so add ${left === 1 ? "it" : "them"} to an invoice by hand`);
      const waiting = ready.slice(0, MAX_LINES);
      if (!waiting.length) continue;
      const due = new Date(now.getTime() + customer.creditPeriodDays * 86_400_000).toISOString().slice(0, 10);
      const invoice = await inTransaction(() => createInvoice(companyId, { customerId: customer.id, invoiceDate: day, dueDate: due, description: "Time and costs", lines: waiting }, SYSTEM));
      numbers.push(invoice.invoiceNumber);
      out.invoices += 1;
    } catch (e) {
      out.skipped.push(`${customer.name}: ${(e as Error).message}`);
    }
  }
  if (numbers.length) await notify({ companyId, title: `${numbers.length} invoice${numbers.length === 1 ? "" : "s"} made from unbilled time and costs`, body: numbers.join(", "), severity: "INFO", entityType: "ArInvoice" });
  if (out.skipped.length) await notify({ companyId, title: "Some unbilled time and costs were not invoiced", body: out.skipped.join("; ").slice(0, 1000), severity: "WARNING", entityType: "ArInvoice" });
  return out;
}
