/**
 * What the Sales settings screen switches on: price rules, invoice links, feedback surveys, the daily digest and
 * progress invoicing. Each one does nothing until the company turns it on.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { roundMoney } from "@exceledge/accounting-domain";
import { z } from "zod";
import { env } from "../../config/env";
import { salesPrefs } from "../../lib/company-settings";

export { salesPrefs };
import { money } from "../../lib/documents";
import { HttpError } from "../../lib/http";
import { mailConfigured, sendMail } from "../../lib/mailer";
import { inTransaction, lockForTransaction, prisma } from "../../lib/prisma";
import { writeAudit } from "../audit/audit.service";
import * as print from "../print/print.service";
import { createInvoice } from "./ar.service";

type Actor = { erpUserId?: number; erpRole?: string; allowCreditOverride?: boolean; meta?: { ipAddress?: string; userAgent?: string } };
const SYSTEM: Actor = { erpUserId: 0, erpRole: "SYSTEM" };
const DAY = 86_400_000;
/* ── Price rules ─────────────────────────────────────────────────────────── */

export const priceRuleBody = z
  .object({
    name: z.string().trim().min(1, "Give the rule a name").max(80),
    customerId: z.string().min(1).nullish(),
    itemId: z.string().min(1).nullish(),
    percent: z.number().min(-100, "A discount can't be more than 100%").max(1000, "Use at most 1000%"),
  })
  .refine((r) => r.customerId || r.itemId, "Choose a customer, a product or both");

export async function listPriceRules(companyId: string) {
  const rules = await prisma.priceRule.findMany({ where: { companyId, isActive: true }, orderBy: { createdAt: "asc" } });
  const [customers, items] = await Promise.all([
    prisma.customer.findMany({ where: { companyId, id: { in: rules.map((r) => r.customerId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
    prisma.inventoryItem.findMany({ where: { companyId, id: { in: rules.map((r) => r.itemId).filter(Boolean) as string[] } }, select: { id: true, name: true } }),
  ]);
  return rules.map((r) => ({
    id: r.id,
    name: r.name,
    customerId: r.customerId,
    customerName: customers.find((c) => c.id === r.customerId)?.name ?? null,
    itemId: r.itemId,
    itemName: items.find((i) => i.id === r.itemId)?.name ?? null,
    percent: Number(r.percent),
  }));
}

export async function createPriceRule(companyId: string, input: z.infer<typeof priceRuleBody>, actor: Actor) {
  if (!(await salesPrefs(companyId)).priceRules) throw new HttpError(409, "Turn on price rules in Sales settings first");
  if (input.customerId && !(await prisma.customer.count({ where: { id: input.customerId, companyId } }))) throw new Error("Customer does not exist");
  if (input.itemId && !(await prisma.inventoryItem.count({ where: { id: input.itemId, companyId } }))) throw new Error("Product or service does not exist");
  const clash = await prisma.priceRule.findFirst({ where: { companyId, isActive: true, customerId: input.customerId ?? null, itemId: input.itemId ?? null } });
  if (clash) throw new HttpError(409, `Rule "${clash.name}" already covers that customer and product; delete it first`);
  const rule = await prisma.priceRule.create({ data: { companyId, name: input.name, customerId: input.customerId ?? null, itemId: input.itemId ?? null, percent: input.percent, createdByErpUserId: actor.erpUserId } });
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "CREATE", entityType: "PriceRule", entityId: rule.id, afterJson: input });
  return rule;
}

export async function deletePriceRule(companyId: string, id: string, actor: Actor) {
  const gone = await prisma.priceRule.updateMany({ where: { id, companyId, isActive: true }, data: { isActive: false } });
  if (!gone.count) throw new HttpError(404, "Price rule does not exist");
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "DELETE", entityType: "PriceRule", entityId: id });
  return { id };
}

/** The item's sales price after the most specific rule: customer and product, then product, then customer. */
export async function priceFor(companyId: string, input: { itemId: string; customerId?: string }) {
  const item = await prisma.inventoryItem.findFirst({ where: { id: input.itemId, companyId }, select: { salesPrice: true } });
  if (!item) throw new Error("Product or service does not exist");
  const base = item.salesPrice == null ? null : money(item.salesPrice);
  if (base == null || !(await salesPrefs(companyId)).priceRules) return { basePrice: base, price: base, rule: null };
  const rules = await prisma.priceRule.findMany({
    where: { companyId, isActive: true, OR: [{ itemId: input.itemId, customerId: input.customerId ?? null }, { itemId: input.itemId, customerId: null }, ...(input.customerId ? [{ itemId: null, customerId: input.customerId }] : [])] },
  });
  const rank = (r: (typeof rules)[number]) => (r.itemId && r.customerId ? 0 : r.itemId ? 1 : 2);
  const rule = rules.sort((a, b) => rank(a) - rank(b))[0];
  if (!rule) return { basePrice: base, price: base, rule: null };
  const price = Math.round(base * (1 + Number(rule.percent) / 100) * 10000) / 10000;
  return { basePrice: base, price, rule: { id: rule.id, name: rule.name, percent: Number(rule.percent) } };
}

/* ── Invoice links ───────────────────────────────────────────────────────── */

const sign = (invoiceId: string) => createHmac("sha256", env.jwtSecret).update(`invoice-link:${invoiceId}`).digest("base64url").slice(0, 32);

/** A link the customer can open without signing in; it only ever shows that one invoice. */
export function invoiceLinkToken(invoiceId: string) {
  return `${Buffer.from(invoiceId).toString("base64url")}.${sign(invoiceId)}`;
}

export function invoiceLink(invoiceId: string) {
  return `${env.webAppUrl}/api/v1/public/invoices/${invoiceLinkToken(invoiceId)}.pdf`;
}

/** The invoice a link token names, or null when the token was altered. */
export function invoiceFromToken(token: string) {
  const [id64, mac] = token.split(".");
  if (!id64 || !mac) return null;
  const invoiceId = Buffer.from(id64, "base64url").toString();
  const want = Buffer.from(sign(invoiceId));
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got) ? invoiceId : null;
}

export async function publicInvoicePdf(token: string) {
  const invoiceId = invoiceFromToken(token);
  const invoice = invoiceId ? await prisma.arInvoice.findFirst({ where: { id: invoiceId }, select: { id: true, companyId: true, status: true } }) : null;
  if (!invoice || invoice.status !== "POSTED") throw new HttpError(404, "This invoice link isn't valid any more");
  return print.invoicePdf(invoice.companyId, invoice.id);
}

/* ── Feedback survey ─────────────────────────────────────────────────────── */

/**
 * After a customer pays an invoice in full, asks them (by email, to reply to the business) for what the company chose:
 * a work request, a review, a referral. At most once per customer in the chosen number of days.
 */
export async function runFeedbackSurveys(companyId: string, now = new Date()) {
  const prefs = await salesPrefs(companyId);
  const asks = [
    prefs.survey.work ? "Is there more work we can do for you? Reply with what you need and we'll get back to you." : "",
    prefs.survey.review ? "How did we do? A short review or testimonial in reply would mean a lot to us." : "",
    prefs.survey.referral ? "Know someone who could use our services? Reply with their name and contact, and we'll take good care of them." : "",
  ].filter(Boolean);
  const out = { sent: 0, failed: 0 };
  if (!asks.length || !mailConfigured()) return out;
  const paid = await prisma.arInvoice.findMany({
    where: { companyId, status: "POSTED", updatedAt: { gte: new Date(now.getTime() - 7 * DAY) }, customer: { status: "ACTIVE", email: { not: null } } },
    include: { customer: { select: { id: true, name: true, contactPerson: true, email: true } } },
    orderBy: { updatedAt: "asc" },
  });
  const header = await print.companyHeader(companyId);
  const profile = await prisma.companyProfile.findFirst({ where: { companyId }, select: { businessEmail: true } });
  const asked = new Set<string>();
  for (const invoice of paid) {
    if (money(invoice.gross) <= 0 || roundMoney(money(invoice.gross) - money(invoice.amountPaid) - money(invoice.amountCredited)) > 0.005) continue;
    if (asked.has(invoice.customerId) || !invoice.customer.email) continue;
    asked.add(invoice.customerId);
    const customerInvoices = await prisma.arInvoice.findMany({ where: { companyId, customerId: invoice.customerId }, select: { id: true } });
    const recent = await prisma.invoiceAction.count({
      where: { companyId, kind: "SURVEY", status: { not: "FAILED" }, invoiceId: { in: customerInvoices.map((i) => i.id) }, createdAt: { gte: new Date(now.getTime() - prefs.survey.everyDays * DAY) } },
    });
    if (recent) continue;
    let claim;
    try {
      claim = await prisma.invoiceAction.create({ data: { companyId, invoiceId: invoice.id, kind: "SURVEY", day: 0, status: "SKIPPED" } });
    } catch {
      continue;
    }
    try {
      await sendMail({
        to: invoice.customer.email,
        replyTo: profile?.businessEmail ?? undefined,
        fromName: header.name,
        subject: `Thank you from ${header.name}`,
        text: [`Dear ${invoice.customer.contactPerson || invoice.customer.name},`, "", `Thank you for paying invoice ${invoice.invoiceNumber}.`, "", ...asks.flatMap((a) => [a, ""]), header.name].join("\n"),
      });
      await prisma.invoiceAction.update({ where: { id: claim.id }, data: { status: "SENT", detail: invoice.customer.email } });
      out.sent += 1;
    } catch (e) {
      await prisma.invoiceAction.update({ where: { id: claim.id }, data: { status: "FAILED", detail: (e as Error).message.slice(0, 300) } });
      out.failed += 1;
    }
  }
  return out;
}

/* ── Daily digest ────────────────────────────────────────────────────────── */

const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Yesterday's sales and collections, with what is overdue, emailed to the business address once a day. */
export async function dailyDigest(companyId: string, now = new Date()) {
  if (!(await salesPrefs(companyId)).dailyDigest || !mailConfigured()) return null;
  const profile = await prisma.companyProfile.findFirst({ where: { companyId }, select: { businessEmail: true } });
  if (!profile?.businessEmail) return null;
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const yesterday = new Date(today.getTime() - DAY);
  const key = `sales-digest:${yesterday.toISOString().slice(0, 10)}`;
  const record = { companyId, collection: "sales-digest", recordId: key, ownerErpUserId: 0 };
  if (await prisma.workspaceRecord.findFirst({ where: record })) return null;
  const [sold, collected, open] = await Promise.all([
    prisma.arInvoice.findMany({ where: { companyId, status: "POSTED", invoiceDate: { gte: yesterday, lt: today } }, select: { gross: true, exchangeRate: true } }),
    prisma.arReceipt.findMany({ where: { companyId, status: "POSTED", receiptDate: { gte: yesterday, lt: today } }, select: { amount: true, exchangeRate: true } }),
    prisma.arInvoice.findMany({ where: { companyId, status: "POSTED" }, select: { gross: true, amountPaid: true, amountCredited: true, exchangeRate: true, dueDate: true, customer: { select: { name: true } } } }),
  ]);
  const inFunctional = (amount: Parameters<typeof money>[0], rate: unknown) => money(amount) * Number(rate);
  const owed = open.map((i) => ({ name: i.customer.name, due: i.dueDate, amount: (money(i.gross) - money(i.amountPaid) - money(i.amountCredited)) * Number(i.exchangeRate) })).filter((i) => i.amount > 0.005);
  const overdue = owed.filter((i) => i.due < today);
  const byCustomer = new Map<string, number>();
  for (const o of overdue) byCustomer.set(o.name, (byCustomer.get(o.name) ?? 0) + o.amount);
  const top = [...byCustomer].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const header = await print.companyHeader(companyId);
  const day = yesterday.toISOString().slice(0, 10);
  await prisma.workspaceRecord.create({ data: { ...record, data: { sentTo: profile.businessEmail } } });
  await sendMail({
    to: profile.businessEmail,
    fromName: header.name,
    subject: `Sales summary for ${day}`,
    text: [
      `Sales summary for ${header.name}, ${day}`,
      "",
      `Invoiced: ${sold.length} invoice(s), ${fmt(sold.reduce((s, i) => s + inFunctional(i.gross, i.exchangeRate), 0))}`,
      `Collected: ${collected.length} payment(s), ${fmt(collected.reduce((s, r) => s + inFunctional(r.amount, r.exchangeRate), 0))}`,
      `Owed to you: ${fmt(owed.reduce((s, o) => s + o.amount, 0))}`,
      `Overdue: ${fmt(overdue.reduce((s, o) => s + o.amount, 0))} on ${overdue.length} invoice(s)`,
      ...(top.length ? ["", "Most overdue:", ...top.map(([name, amount]) => `  ${name}: ${fmt(amount)}`)] : []),
      "",
      "Amounts are in your functional currency. Turn this email off in Sales settings.",
    ].join("\n"),
  });
  return { to: profile.businessEmail, day };
}

/* ── Progress invoicing ──────────────────────────────────────────────────── */

export const progressBody = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  lines: z.array(z.object({ lineId: z.string().min(1), percent: z.number().gt(0).max(100) })).min(1, "Choose at least one line to bill"),
  creditOverride: z.boolean().optional(),
});

/** What each estimate line has been billed so far on live invoices. */
export async function estimateProgress(companyId: string, estimateId: string) {
  const doc = await prisma.commercialDocument.findFirst({ where: { id: estimateId, companyId }, include: { lines: { orderBy: { lineNumber: "asc" } } } });
  if (!doc) throw new HttpError(404, "Estimate does not exist");
  return doc.lines.map((l) => {
    const quantity = Number(l.quantity);
    const billed = Number(l.billedQuantity);
    return { lineId: l.id, description: l.description, quantity, billed, remaining: roundMoney(quantity - billed), billedPercent: quantity ? Math.round((billed / quantity) * 10000) / 100 : 0, net: money(l.net) };
  });
}

/**
 * Bills part of an estimate. Each chosen line is billed at a percentage of its quantity, never more than is left; the
 * estimate stays open until every line is fully billed. Voiding the invoice gives the quantity back.
 */
export async function progressInvoice(companyId: string, estimateId: string, input: z.infer<typeof progressBody>, actor: Actor) {
  if (!(await salesPrefs(companyId)).progressInvoicing) throw new HttpError(409, "Turn on progress invoicing in Sales settings first");
  return inTransaction(async () => {
    await lockForTransaction(`commercial:${estimateId}`);
    const doc = await prisma.commercialDocument.findFirst({ where: { id: estimateId, companyId }, include: { lines: true } });
    if (!doc) throw new HttpError(404, "Estimate does not exist");
    if (doc.kind !== "ESTIMATE" && doc.kind !== "PROPOSAL") throw new Error("Only estimates and proposals can be progress invoiced");
    if (doc.status !== "PENDING" && doc.status !== "ACCEPTED") throw new HttpError(409, `This estimate is ${doc.status.toLowerCase()} and can't be invoiced`);
    if (!doc.customerId) throw new Error("Add this lead as a customer before invoicing");
    const seen = new Set<string>();
    const lines = input.lines.map((p) => {
      const l = doc.lines.find((x) => x.id === p.lineId);
      if (!l) throw new Error("A line isn't on this estimate");
      if (seen.has(l.id)) throw new Error(`Line ${l.lineNumber} is listed twice`);
      seen.add(l.id);
      const quantity = Number(l.quantity);
      const qty = Math.round(((quantity * p.percent) / 100) * 10000) / 10000;
      const left = quantity - Number(l.billedQuantity);
      if (qty > left + 0.00005) throw new Error(`Line ${l.lineNumber} has only ${Math.round((left / quantity) * 10000) / 100}% left to bill`);
      if (qty <= 0) throw new Error(`Line ${l.lineNumber} is too small to bill at ${p.percent}%`);
      return {
        description: l.description,
        quantity: qty,
        unitPrice: Number(l.unitPrice),
        discount: quantity ? Math.round(((Number(l.discount) * qty) / quantity) * 100) / 100 : 0,
        taxCode: l.taxCode,
        accountId: l.accountId,
        itemId: l.itemId,
        estimateLineId: l.id,
        estimateQuantity: qty,
      };
    });
    const invoice = await createInvoice(
      companyId,
      { customerId: doc.customerId, invoiceDate: input.date ?? new Date().toISOString().slice(0, 10), dueDate: input.dueDate, currency: doc.currency, description: `Progress invoice on ${doc.kind === "PROPOSAL" ? "proposal" : "estimate"} ${doc.number}`, lines, estimateId: doc.id },
      actor,
    );
    for (const l of lines) await prisma.commercialDocumentLine.update({ where: { id: l.estimateLineId }, data: { billedQuantity: { increment: l.estimateQuantity } } });
    const fresh = await prisma.commercialDocumentLine.findMany({ where: { documentId: doc.id } });
    const done = fresh.every((l) => Number(l.billedQuantity) >= Number(l.quantity) - 0.00005);
    await prisma.commercialDocument.update({ where: { id: doc.id }, data: { convertedToType: "ArInvoice", convertedToId: invoice.id, convertedToNumber: invoice.invoiceNumber, ...(done ? { status: "CONVERTED" } : {}) } });
    await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "CONVERT", entityType: "CommercialDocument", entityId: doc.id, afterJson: { progressInvoice: invoice.invoiceNumber, lines: input.lines } });
    return { invoice, progress: await estimateProgress(companyId, doc.id), complete: done };
  });
}
