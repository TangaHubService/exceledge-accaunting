/**
 * Billable time (Time settings) and billable expenses (Expenses settings) charged on invoices. Recording time posts
 * nothing; only the invoice that charges it posts, through the normal invoice journal. Each time entry or bill line
 * is claimed by one posted invoice at a time, with a conditional update so two invoices can't both win.
 */
import { z } from "zod";
import { expensePrefs, timePrefs } from "../../lib/company-settings";
import { money } from "../../lib/documents";
import { type Actor, HttpError, notFound } from "../../lib/http";
import { prisma } from "../../lib/prisma";
import { writeAudit } from "../audit/audit.service";
import { timeAmount } from "./team.service";

type ChargeLine = { timeActivityId?: string | null; billableLineId?: string | null };

const hoursOf = (minutes: number) => Math.round((minutes / 60) * 10000) / 10000;
const clock = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/** Billable time for a customer that no posted invoice has charged yet, oldest first, with the invoice line it makes. */
export async function unbilledTime(companyId: string, customerId: string) {
  if (!(await prisma.customer.count({ where: { id: customerId, companyId } }))) throw new HttpError(404, "Customer does not exist");
  if (!(await timePrefs(companyId)).billable) return [];
  const rows = await prisma.timeActivity.findMany({
    where: { companyId, customerId, billable: true, billedInvoiceId: null },
    include: { project: { select: { name: true } } },
    orderBy: [{ activityDate: "asc" }, { createdAt: "asc" }],
    take: 1000,
  });
  const items = new Map(
    (await prisma.inventoryItem.findMany({ where: { companyId, id: { in: rows.map((r) => r.itemId).filter(Boolean) as string[] } }, select: { id: true, name: true, salesTaxCode: true, incomeAccountId: true } })).map((i) => [i.id, i]),
  );
  return rows.map((r) => {
    const item = r.itemId ? items.get(r.itemId) : undefined;
    const date = r.activityDate.toISOString().slice(0, 10);
    return {
      timeActivityId: r.id,
      date,
      personName: r.personName,
      projectName: r.project?.name ?? null,
      itemId: r.itemId,
      service: item?.name ?? r.service ?? null,
      taxCode: item?.salesTaxCode ?? null,
      minutes: r.durationMinutes,
      hours: hoursOf(r.durationMinutes),
      hourlyRate: Number(r.hourlyRate ?? 0),
      amount: timeAmount(r),
      notes: r.notes,
      description: [item?.name ?? r.service ?? "Time", `${r.personName}, ${date} (${clock(r.durationMinutes)})`, r.notes].filter(Boolean).join(" · ").slice(0, 500),
    };
  });
}

/**
 * Makes the time entries and bill lines an invoice charges match its lines: new ones are claimed, ones no longer on
 * it are freed. Runs inside the invoice's transaction, after its lines are written.
 */
export async function syncInvoiceCharges(companyId: string, customerId: string, invoiceId: string, lines: ChargeLine[]) {
  const timeIds = lines.map((l) => l.timeActivityId).filter(Boolean) as string[];
  const costIds = lines.map((l) => l.billableLineId).filter(Boolean) as string[];
  if (new Set(timeIds).size !== timeIds.length) throw new Error("The same billable time is on the invoice twice");
  if (new Set(costIds).size !== costIds.length) throw new Error("The same billable expense is on the invoice twice");

  await prisma.timeActivity.updateMany({ where: { companyId, billedInvoiceId: invoiceId, id: { notIn: timeIds } }, data: { billedInvoiceId: null } });
  await prisma.apBillLine.updateMany({ where: { billedInvoiceId: invoiceId, id: { notIn: costIds }, bill: { companyId } }, data: { billedInvoiceId: null } });

  if (timeIds.length) {
    if (!(await timePrefs(companyId)).billable) throw new Error("Turn on billable time in Time settings to charge time on");
    const claimed = await prisma.timeActivity.updateMany({
      where: { companyId, id: { in: timeIds }, billable: true, customerId, OR: [{ billedInvoiceId: null }, { billedInvoiceId: invoiceId }] },
      data: { billedInvoiceId: invoiceId },
    });
    if (claimed.count !== timeIds.length) throw new Error("Billable time on this invoice is already billed, isn't billable, or is for another customer");
  }
  if (costIds.length) {
    if (!(await expensePrefs(companyId)).billable) throw new Error("Turn on billable expenses in Expenses settings to charge costs on");
    const claimed = await prisma.apBillLine.updateMany({
      where: { id: { in: costIds }, billable: true, customerId, bill: { companyId, status: "POSTED" }, OR: [{ billedInvoiceId: null }, { billedInvoiceId: invoiceId }] },
      data: { billedInvoiceId: invoiceId },
    });
    if (claimed.count !== costIds.length) throw new Error("A billable expense on this invoice is already charged, isn't billable, or is for another customer");
  }
}

/** A voided invoice gives back the time and costs it charged, so they can be billed again. */
export async function releaseInvoiceCharges(companyId: string, invoiceId: string) {
  const time = await prisma.timeActivity.updateMany({ where: { companyId, billedInvoiceId: invoiceId }, data: { billedInvoiceId: null } });
  const costs = await prisma.apBillLine.updateMany({ where: { billedInvoiceId: invoiceId, bill: { companyId } }, data: { billedInvoiceId: null } });
  return { time: time.count, costs: costs.count };
}

/* ── Customer billing rates ─────────────────────────────────────────────── */

export const rateBody = z.object({ customerId: z.string().min(1), itemId: z.string().min(1), hourlyRate: z.number().positive("Enter a rate above zero").max(1e12) });

export async function listRates(companyId: string, customerId?: string) {
  const rates = await prisma.customerBillingRate.findMany({ where: { companyId, ...(customerId ? { customerId } : {}) }, orderBy: { createdAt: "asc" }, take: 2000 });
  const items = new Map((await prisma.inventoryItem.findMany({ where: { companyId, id: { in: rates.map((r) => r.itemId) } }, select: { id: true, name: true, salesPrice: true } })).map((i) => [i.id, i]));
  return rates.map((r) => ({ id: r.id, customerId: r.customerId, itemId: r.itemId, service: items.get(r.itemId)?.name ?? "", standardRate: items.get(r.itemId)?.salesPrice == null ? null : money(items.get(r.itemId)!.salesPrice!), hourlyRate: money(r.hourlyRate) }));
}

export async function saveRate(companyId: string, input: z.infer<typeof rateBody>, actor: Actor) {
  if (!(await prisma.customer.count({ where: { id: input.customerId, companyId } }))) throw new Error("Choose an existing customer");
  const item = await prisma.inventoryItem.findFirst({ where: { id: input.itemId, companyId } });
  if (!item) throw new Error("Choose an existing service");
  if (item.type !== "SERVICE") throw new Error(`${item.name} is not a service`);
  const key = { companyId_customerId_itemId: { companyId, customerId: input.customerId, itemId: input.itemId } };
  const before = await prisma.customerBillingRate.findUnique({ where: key });
  const row = await prisma.customerBillingRate.upsert({ where: key, create: { companyId, ...input }, update: { hourlyRate: input.hourlyRate } });
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: before ? "UPDATE" : "CREATE", entityType: "CustomerBillingRate", entityId: row.id, beforeJson: before ? { hourlyRate: money(before.hourlyRate) } : undefined, afterJson: { customerId: input.customerId, service: item.name, hourlyRate: input.hourlyRate }, ...actor.meta });
  return { id: row.id, customerId: row.customerId, itemId: row.itemId, hourlyRate: money(row.hourlyRate) };
}

export async function deleteRate(companyId: string, id: string, actor: Actor) {
  const row = await prisma.customerBillingRate.findFirst({ where: { id, companyId } });
  if (!row) throw notFound("Billing rate");
  await prisma.customerBillingRate.delete({ where: { id } });
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "DELETE", entityType: "CustomerBillingRate", entityId: id, beforeJson: { customerId: row.customerId, itemId: row.itemId, hourlyRate: money(row.hourlyRate) }, ...actor.meta });
  return { id };
}

/* ── Time by customer and customer profitability ────────────────────────── */

type Range = { from?: Date; to?: Date };
const during = (r: Range) => (r.from || r.to ? { ...(r.from ? { gte: r.from } : {}), ...(r.to ? { lte: r.to } : {}) } : undefined);
const round = (n: number) => Math.round(n * 100) / 100;

/** Hours and billable amounts per customer: billed, waiting to be billed, and not billable. */
export async function timeByCustomer(companyId: string, range: Range) {
  const rows = await prisma.timeActivity.findMany({ where: { companyId, activityDate: during(range) }, take: 20000 });
  const names = new Map((await prisma.customer.findMany({ where: { companyId, id: { in: rows.map((r) => r.customerId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const out = new Map<string, { customer: string; hours: number; billableHours: number; billed: number; unbilled: number; nonBillableHours: number }>();
  for (const r of rows) {
    const key = r.customerId ?? "";
    const into = out.get(key) ?? { customer: r.customerId ? names.get(r.customerId) ?? r.customerName ?? "" : "No customer", hours: 0, billableHours: 0, billed: 0, unbilled: 0, nonBillableHours: 0 };
    const h = r.durationMinutes / 60;
    into.hours = round(into.hours + h);
    if (r.billable) {
      into.billableHours = round(into.billableHours + h);
      if (r.billedInvoiceId) into.billed = round(into.billed + timeAmount(r));
      else into.unbilled = round(into.unbilled + timeAmount(r));
    } else into.nonBillableHours = round(into.nonBillableHours + h);
    out.set(key, into);
  }
  return [...out.values()].sort((a, b) => a.customer.localeCompare(b.customer));
}

/**
 * Income from posted invoices less credit notes, and the costs put on the customer through bill lines, in the
 * functional currency. Labour cost needs cost rates, which come with Projects.
 */
export async function customerProfitability(companyId: string, range: Range) {
  const [invoices, notes, costs] = await Promise.all([
    prisma.arInvoice.findMany({ where: { companyId, status: "POSTED", invoiceDate: during(range), OR: [{ sourceDocumentType: null }, { sourceDocumentType: { not: "CustomerOpening" } }] }, select: { customerId: true, net: true, discount: true, exchangeRate: true } }),
    prisma.arCreditNote.findMany({ where: { companyId, status: "POSTED", noteDate: during(range) }, select: { customerId: true, net: true, exchangeRate: true } }),
    prisma.apBillLine.findMany({ where: { customerId: { not: null }, bill: { companyId, status: "POSTED", billDate: during(range) } }, select: { customerId: true, net: true, bill: { select: { exchangeRate: true } } } }),
  ]);
  const ids = [...new Set([...invoices.map((i) => i.customerId), ...notes.map((n) => n.customerId), ...costs.map((c) => c.customerId!)])];
  const names = new Map((await prisma.customer.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const out = new Map<string, { id: string; customer: string; income: number; costs: number }>();
  const at = (id: string) => out.get(id) ?? out.set(id, { id, customer: names.get(id) ?? "", income: 0, costs: 0 }).get(id)!;
  for (const i of invoices) at(i.customerId).income += (money(i.net) - money(i.discount)) * Number(i.exchangeRate);
  for (const n of notes) at(n.customerId).income -= money(n.net) * Number(n.exchangeRate);
  for (const c of costs) at(c.customerId!).costs += money(c.net) * Number(c.bill.exchangeRate);
  return [...out.values()]
    .map((r) => ({ ...(r.id ? { open: `/customers/${r.id}` } : {}), customer: r.customer, income: round(r.income), costs: round(r.costs), profit: round(r.income - r.costs), margin: r.income ? round(((r.income - r.costs) / r.income) * 100) : "" }))
    .sort((a, b) => a.customer.localeCompare(b.customer));
}
