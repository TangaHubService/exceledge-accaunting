/**
 * Mobile money payments from an invoice's pay link. The provider's confirmation is saved first and the customer receipt
 * is posted after, so money that arrived is never forgotten: if the receipt can't post, the payment stays on the Online
 * payments page and is tried again. One provider reference makes one receipt, however often the provider tells us.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { roundMoney } from "@exceledge/accounting-domain";
import type { OnlinePayment, PaymentConnection } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env";
import { money } from "../../lib/documents";
import { type Actor, HttpError, isoDay, notFound } from "../../lib/http";
import { pageArgs, type PageRequest, pageResult } from "../../lib/pagination";
import { isPracticeCompany } from "../../lib/practice";
import { autonomousPrisma, inTransaction, lockForTransaction, prisma } from "../../lib/prisma";
import { createReceipt } from "../ar/ar.service";
import { invoiceLink } from "../ar/invoice-link";
import { writeAudit } from "../audit/audit.service";
import { notify } from "../notifications/notification.service";
import { seal, unseal } from "../workspace/employee-privacy";
import * as paypack from "./paypack";

const SYSTEM: Actor = { erpUserId: 0, erpRole: "SYSTEM" };
const MINUTE = 60_000;
/** How long a phone prompt stays open before another may be sent for the same invoice. */
const PROMPT_MS = 5 * MINUTE;
/** After this the payment counts as abandoned. A late confirmation still records it. */
const GIVE_UP_MS = 24 * 60 * MINUTE;
const MAX_REQUESTS_A_DAY = 10;
const PROVIDER = "PAYPACK";

export const PAYMENT_STATUSES = ["PENDING", "PAID", "RECORDED", "FAILED", "EXPIRED", "UNMATCHED"] as const;

/* ── Connecting the company's merchant account ───────────────────────────── */

const keysOf = (c: PaymentConnection): paypack.Keys => ({ clientId: unseal(c.clientId), clientSecret: unseal(c.clientSecret) });
/** Keys are only ever stored encrypted, so without the server's encryption key nothing can be connected. */
const canStoreKeys = () => Boolean(env.fieldEncryptionKey);
const webhookUrl = (token: string) => `${env.webAppUrl}/api/v1/public/paypack/${token}`;

export async function connectionStatus(companyId: string) {
  const c = await prisma.paymentConnection.findUnique({ where: { companyId } });
  return {
    available: canStoreKeys(),
    connected: Boolean(c),
    financialAccountId: c?.financialAccountId ?? null,
    clientIdEnding: c && canStoreKeys() ? unseal(c.clientId).slice(-4) : null,
    webhookUrl: c ? webhookUrl(c.webhookToken) : null,
  };
}

const key = (label: string) => z.string().trim().min(8, `Enter the ${label}`).max(500);
export const connectBody = z.object({
  clientId: key("client ID"),
  clientSecret: key("client secret"),
  webhookSecret: key("webhook signing key"),
  financialAccountId: z.string().min(1, "Choose the account payments go into"),
});

async function rwfAccount(companyId: string, id: string) {
  const account = await prisma.financialAccount.findFirst({ where: { id, companyId, isActive: true } });
  if (!account) throw new HttpError(400, "financialAccountId: Choose an active account");
  if (account.currency !== "RWF") throw new HttpError(400, "financialAccountId: Mobile money pays in RWF, so choose an RWF account");
}

export async function connect(companyId: string, input: z.infer<typeof connectBody>, actor: Actor) {
  if (!canStoreKeys()) throw new HttpError(409, "Not available yet: the server has no key to store payment details safely");
  if (await isPracticeCompany(companyId)) throw new HttpError(409, "The practice company can't take real payments");
  await rwfAccount(companyId, input.financialAccountId);
  try {
    await paypack.checkKeys(input);
  } catch (e) {
    const err = e as paypack.PaypackError;
    throw new HttpError(400, err.refused ? "clientSecret: Paypack didn't accept these keys. Check both and try again" : "Paypack didn't answer, so the keys couldn't be checked. Try again shortly");
  }
  const data = { provider: PROVIDER, clientId: seal(input.clientId), clientSecret: seal(input.clientSecret), webhookSecret: seal(input.webhookSecret), financialAccountId: input.financialAccountId };
  await prisma.paymentConnection.upsert({ where: { companyId }, update: data, create: { companyId, ...data, webhookToken: randomBytes(24).toString("base64url"), createdByErpUserId: actor.erpUserId } });
  await audit(companyId, actor, "CONNECT", companyId, { provider: PROVIDER, financialAccountId: input.financialAccountId });
  return connectionStatus(companyId);
}

export async function changeAccount(companyId: string, financialAccountId: string, actor: Actor) {
  const before = await prisma.paymentConnection.findUnique({ where: { companyId } });
  if (!before) throw notFound("Payment connection");
  await rwfAccount(companyId, financialAccountId);
  await prisma.paymentConnection.update({ where: { companyId }, data: { financialAccountId } });
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "UPDATE", entityType: "PaymentConnection", entityId: companyId, beforeJson: { financialAccountId: before.financialAccountId }, afterJson: { financialAccountId }, ...actor.meta });
  return connectionStatus(companyId);
}

export async function disconnect(companyId: string, actor: Actor) {
  const waiting = await prisma.onlinePayment.count({ where: { companyId, OR: [{ status: "PAID" }, { status: "PENDING", createdAt: { gt: new Date(Date.now() - 60 * MINUTE) } }] } });
  if (waiting) throw new HttpError(409, `${waiting} payment${waiting === 1 ? " is" : "s are"} still being handled. Disconnect once ${waiting === 1 ? "it is" : "they are"} finished`);
  const gone = await prisma.paymentConnection.deleteMany({ where: { companyId } });
  if (!gone.count) throw notFound("Payment connection");
  await audit(companyId, actor, "DISCONNECT", companyId, {});
  return connectionStatus(companyId);
}

const audit = (companyId: string, actor: Actor, action: string, entityId: string, afterJson: object) =>
  writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action, entityType: action.includes("CONNECT") ? "PaymentConnection" : "OnlinePayment", entityId, afterJson: afterJson as never, ...actor.meta });

/* ── Pay links ───────────────────────────────────────────────────────────── */

type Payable = { id: string; companyId: string; status: string; currency: string; gross: unknown; amountPaid: unknown; amountCredited: unknown };
const owed = (i: Payable) => (i.status === "POSTED" ? roundMoney(money(i.gross as number) - money(i.amountPaid as number) - money(i.amountCredited as number)) : 0);
/** Mobile money moves whole francs. */
const payableNow = (i: Payable) => (i.currency === "RWF" ? Math.floor(owed(i)) : 0);

const sign = (invoiceId: string) => createHmac("sha256", env.jwtSecret).update(`pay-link:${invoiceId}`).digest("base64url").slice(0, 32);
const payUrl = (invoiceId: string) => `${env.webAppUrl}/pay/${Buffer.from(invoiceId).toString("base64url")}.${sign(invoiceId)}`;

/** The pay link to put in an email, or null when this invoice can't be paid online. */
export async function payLinkFor(invoice: Payable) {
  if (payableNow(invoice) < paypack.MINIMUM_RWF || !canStoreKeys()) return null;
  return (await prisma.paymentConnection.count({ where: { companyId: invoice.companyId } })) ? payUrl(invoice.id) : null;
}

export async function invoicePayLink(companyId: string, invoiceId: string) {
  const invoice = await prisma.arInvoice.findFirst({ where: { id: invoiceId, companyId } });
  if (!invoice) throw notFound("Invoice");
  return { url: await payLinkFor(invoice) };
}

async function invoiceByToken(token: string) {
  const [id64, mac] = token.split(".");
  const invoiceId = Buffer.from(id64 ?? "", "base64url").toString();
  const [want, got] = [Buffer.from(sign(invoiceId)), Buffer.from(mac ?? "")];
  const invoice = want.length === got.length && timingSafeEqual(want, got) ? await prisma.arInvoice.findUnique({ where: { id: invoiceId } }) : null;
  if (!invoice || invoice.status !== "POSTED") throw new HttpError(404, "This payment link isn't valid any more");
  return invoice;
}

/** Keeps the first three and last two digits, enough for the payer to know their own number. */
const mask = (phone: string) => `${phone.slice(0, 3)}*****${phone.slice(-2)}`;
/** Money that arrived is "paid" to the customer whether or not it is in our books yet. */
const seenByPayer = (p: OnlinePayment) => ({
  id: p.id,
  amount: money(p.amount),
  phone: mask(p.phone),
  state: p.status === "PAID" || p.status === "RECORDED" ? "PAID" : p.status === "PENDING" && Date.now() - p.createdAt.getTime() < PROMPT_MS ? "WAITING" : p.status === "FAILED" ? "FAILED" : "NOT_CONFIRMED",
});

export async function publicInvoice(token: string) {
  const invoice = await invoiceByToken(token);
  const [profile, company, connected, latest] = await Promise.all([
    prisma.companyProfile.findFirst({ where: { companyId: invoice.companyId }, select: { registeredName: true } }),
    prisma.company.findUniqueOrThrow({ where: { id: invoice.companyId }, select: { name: true } }),
    prisma.paymentConnection.count({ where: { companyId: invoice.companyId } }),
    prisma.onlinePayment.findFirst({ where: { invoiceId: invoice.id }, orderBy: { createdAt: "desc" } }),
  ]);
  return {
    business: profile?.registeredName || company.name || "This business",
    invoiceNumber: invoice.invoiceNumber,
    dueDate: invoice.dueDate.toISOString().slice(0, 10),
    currency: invoice.currency,
    total: money(invoice.gross),
    balance: owed(invoice),
    payable: connected && canStoreKeys() && payableNow(invoice) >= paypack.MINIMUM_RWF ? payableNow(invoice) : 0,
    minimum: paypack.MINIMUM_RWF,
    invoiceUrl: invoiceLink(invoice.id),
    latest: latest ? seenByPayer(latest) : null,
  };
}

export const payBody = z.object({
  phone: z.string().transform((v) => v.replace(/[\s-]/g, "").replace(/^\+?25(?=07)/, "")).pipe(z.string().regex(/^07[2389]\d{7}$/, "Enter an MTN or Airtel number, such as 0788123456")),
  amount: z.number().int("Use whole francs").min(paypack.MINIMUM_RWF, `Pay at least RWF ${paypack.MINIMUM_RWF}`),
});

export async function startPayment(token: string, input: z.infer<typeof payBody>) {
  const invoice = await invoiceByToken(token);
  const connection = await prisma.paymentConnection.findUnique({ where: { companyId: invoice.companyId } });
  if (!connection || !canStoreKeys()) throw new HttpError(409, "This business doesn't take mobile money here at the moment");
  const claimed = await inTransaction(async () => {
    await lockForTransaction(`pay-invoice:${invoice.id}`);
    const fresh = await prisma.arInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
    if (input.amount > payableNow(fresh)) throw new HttpError(409, payableNow(fresh) > 0 ? `amount: Only RWF ${payableNow(fresh).toLocaleString("en-US")} is still owed` : "This invoice is already paid");
    const today = await prisma.onlinePayment.findMany({ where: { invoiceId: invoice.id, createdAt: { gt: new Date(Date.now() - GIVE_UP_MS) } }, orderBy: { createdAt: "desc" } });
    const open = today.find((p) => p.status === "PAID" || (p.status === "PENDING" && Date.now() - p.createdAt.getTime() < PROMPT_MS));
    if (open?.phone === input.phone && money(open.amount) === input.amount) return { payment: open, isNew: false };
    if (open) throw new HttpError(409, `A request was just sent to ${mask(open.phone)}. Approve it there, or wait five minutes and try again`);
    if (today.length >= MAX_REQUESTS_A_DAY) throw new HttpError(429, "Too many tries for this invoice today. Contact the business to pay another way");
    const payment = await prisma.onlinePayment.create({ data: { companyId: invoice.companyId, invoiceId: invoice.id, customerId: invoice.customerId, provider: PROVIDER, phone: input.phone, amount: input.amount, nextCheckAt: new Date(Date.now() + MINUTE) } });
    return { payment, isNew: true };
  });
  if (!claimed.isNew) return seenByPayer(claimed.payment);
  try {
    const reference = await paypack.requestPayment(keysOf(connection), { amount: input.amount, phone: input.phone });
    await nameRequest(invoice.companyId, claimed.payment.id, reference);
  } catch (e) {
    const err = e as paypack.PaypackError;
    // Refused: no money can move, so the customer may try again at once. No answer: it may have worked, so keep waiting.
    await prisma.onlinePayment.updateMany({ where: { id: claimed.payment.id, status: "PENDING" }, data: { status: err.refused === true ? "FAILED" : "PENDING", lastError: err.message.slice(0, 500), nextCheckAt: null } });
    if (err.badKeys) await notify({ companyId: invoice.companyId, title: "Mobile money payments have stopped working", body: "Paypack no longer accepts the saved keys. Connect again in Settings, Online payments.", severity: "CRITICAL", entityType: "PaymentConnection", entityId: invoice.companyId });
    if (err.refused === true) throw new HttpError(502, "The payment request couldn't be sent. Check the number and try again");
  }
  return seenByPayer(await prisma.onlinePayment.findUniqueOrThrow({ where: { id: claimed.payment.id } }));
}

/** Saves the provider's reference on the request. Its confirmation can beat this answer and be waiting as unmatched money. */
async function nameRequest(companyId: string, id: string, reference: string) {
  const early = await inTransaction(async () => {
    await lockForTransaction(`online-payment:${PROVIDER}:${reference}`);
    const money = await prisma.onlinePayment.findFirst({ where: { companyId, provider: PROVIDER, reference, status: "UNMATCHED" } });
    if (money) await prisma.onlinePayment.delete({ where: { id: money.id } });
    await prisma.onlinePayment.updateMany({ where: { id, reference: null }, data: { reference, ...(money ? { status: "PAID", amount: money.amount, fee: money.fee, confirmedAt: money.confirmedAt, nextCheckAt: new Date() } : {}) } });
    return Boolean(money);
  });
  if (early) await recordPayment(companyId, id).catch(() => null);
}

export async function publicPayment(token: string, id: string) {
  const invoice = await invoiceByToken(token);
  const payment = await prisma.onlinePayment.findFirst({ where: { id, invoiceId: invoice.id } });
  if (!payment) throw notFound("Payment");
  return seenByPayer(payment);
}

/* ── Confirmation from the provider ──────────────────────────────────────── */

export async function receiveNotification(token: string, rawBody: Buffer | undefined, signature: string | undefined, body: unknown) {
  const connection = await prisma.paymentConnection.findUnique({ where: { webhookToken: token } });
  if (!connection) throw new HttpError(404, "Unknown address");
  if (!rawBody || !paypack.signatureValid(unseal(connection.webhookSecret), rawBody, signature)) throw new HttpError(401, "The signature doesn't match");
  const event = (body ?? {}) as { kind?: unknown; data?: unknown };
  const outcome = event.kind === "transaction:processed" ? paypack.readOutcome(event.data) : null;
  if (outcome) await applyOutcome(connection.companyId, outcome);
  return { received: true };
}

/** Saves what the provider says, then posts the receipt. Safe to call any number of times for one payment. */
export async function applyOutcome(companyId: string, outcome: paypack.Outcome) {
  if (outcome.status === "pending") return null;
  const saved = await inTransaction(async () => {
    await lockForTransaction(`online-payment:${PROVIDER}:${outcome.reference}`);
    let payment = await prisma.onlinePayment.findUnique({ where: { provider_reference: { provider: PROVIDER, reference: outcome.reference } } });
    if (payment && payment.companyId !== companyId) throw new HttpError(409, "This payment belongs to another account");
    if (!payment) {
      // Our request got no answer, so the reference is new to us: match it on the number and amount, if only one fits.
      const waiting = await prisma.onlinePayment.findMany({ where: { companyId, reference: null, status: { in: ["PENDING", "EXPIRED"] }, amount: outcome.amount, phone: { endsWith: outcome.phone.slice(-9) || "none" }, createdAt: { gt: new Date(Date.now() - 2 * GIVE_UP_MS) } } });
      if (waiting.length === 1) payment = await prisma.onlinePayment.update({ where: { id: waiting[0].id }, data: { reference: outcome.reference } });
    }
    if (outcome.status === "failed") {
      if (payment && ["PENDING", "EXPIRED"].includes(payment.status)) await prisma.onlinePayment.update({ where: { id: payment.id }, data: { status: "FAILED", nextCheckAt: null, lastError: "Not approved on the phone" } });
      return null;
    }
    const paid = { amount: outcome.amount, fee: outcome.fee, confirmedAt: new Date(), lastError: null, nextCheckAt: new Date() };
    if (!payment) return prisma.onlinePayment.create({ data: { companyId, provider: PROVIDER, reference: outcome.reference, phone: outcome.phone, status: "UNMATCHED", ...paid, nextCheckAt: null } });
    if (["PAID", "RECORDED", "UNMATCHED"].includes(payment.status)) return null;
    return prisma.onlinePayment.update({ where: { id: payment.id }, data: { status: "PAID", ...paid } });
  });
  if (!saved) return null;
  if (saved.status === "UNMATCHED") {
    await notify({ companyId, title: "A mobile money payment needs an invoice", body: `RWF ${money(saved.amount).toLocaleString("en-US")} arrived and doesn't match a payment request. Choose its invoice under Online payments.`, severity: "WARNING", entityType: "OnlinePayment", entityId: saved.id });
    return saved;
  }
  return recordPayment(companyId, saved.id).catch(() => null);
}

/**
 * Posts the customer receipt for a confirmed payment. What is no longer owed on the invoice (paid another way, or
 * voided, meanwhile) stays on the customer's account as credit.
 */
export async function recordPayment(companyId: string, id: string, options: { date?: string; actor?: Actor } = {}) {
  try {
    return await inTransaction(async () => {
      await lockForTransaction(`online-payment:${id}`);
      const payment = await prisma.onlinePayment.findFirst({ where: { id, companyId } });
      if (!payment) throw notFound("Payment");
      if (payment.status !== "PAID" || !payment.customerId || !payment.invoiceId) throw new HttpError(409, payment.status === "RECORDED" ? "This payment is already in the books" : "This payment isn't ready to record");
      const connection = await prisma.paymentConnection.findUnique({ where: { companyId } });
      if (!connection) throw new Error("Connect the mobile money account again to record this payment");
      const invoice = await prisma.arInvoice.findFirstOrThrow({ where: { id: payment.invoiceId, companyId } });
      const amount = money(payment.amount);
      const applied = Math.max(0, Math.min(amount, invoice.currency === "RWF" ? owed(invoice) : 0));
      const receipt = await createReceipt(companyId, {
        customerId: payment.customerId,
        receiptDate: options.date ?? (payment.confirmedAt ?? new Date()).toISOString().slice(0, 10),
        method: "MOBILE_MONEY",
        amount,
        currency: "RWF",
        reference: payment.reference ?? undefined,
        description: `Mobile money payment for ${invoice.invoiceNumber}`,
        allocations: applied > 0 ? [{ invoiceId: invoice.id, amount: applied }] : [],
        financialAccountId: connection.financialAccountId,
      }, options.actor ?? SYSTEM);
      return prisma.onlinePayment.update({ where: { id }, data: { status: "RECORDED", receiptId: receipt.id, lastError: null, nextCheckAt: null } });
    });
  } catch (e) {
    // Written outside the failed transaction, so the reason survives it.
    const row = await autonomousPrisma.onlinePayment.findFirst({ where: { id, companyId, status: "PAID" } });
    if (row) {
      const attempts = row.attempts + 1;
      await autonomousPrisma.onlinePayment.update({ where: { id }, data: { attempts, lastError: (e as Error).message.slice(0, 500), nextCheckAt: new Date(Date.now() + Math.min(2 ** attempts, 360) * MINUTE) } });
      if (attempts === 1) await notify({ companyId, title: "A mobile money payment isn't in the books yet", body: `RWF ${money(row.amount).toLocaleString("en-US")} was received but couldn't be recorded: ${(e as Error).message}`.slice(0, 500), severity: "WARNING", entityType: "OnlinePayment", entityId: id });
    }
    throw e;
  }
}

async function checkWithProvider(payment: OnlinePayment, connection: PaymentConnection) {
  const outcome = payment.reference ? await paypack.lookUp(keysOf(connection), payment.reference) : null;
  if (outcome && outcome.status !== "pending") await applyOutcome(payment.companyId, outcome);
}

/** Asks about payments whose confirmation hasn't come, and records confirmed ones that couldn't post earlier. */
export async function followUpPayments(now = new Date(), limit = 50) {
  const out = { checked: 0, recorded: 0, expired: 0 };
  const due = await prisma.onlinePayment.findMany({ where: { status: { in: ["PENDING", "PAID"] }, OR: [{ nextCheckAt: { lte: now } }, { status: "PENDING", createdAt: { lt: new Date(now.getTime() - GIVE_UP_MS) } }] }, orderBy: { nextCheckAt: "asc" }, take: limit });
  for (const p of due) {
    if (p.status === "PAID") {
      out.recorded += await recordPayment(p.companyId, p.id).then(() => 1, () => 0);
      continue;
    }
    const age = now.getTime() - p.createdAt.getTime();
    const next = new Date(now.getTime() + (age < 10 * MINUTE ? MINUTE : 30 * MINUTE));
    const claimed = await prisma.onlinePayment.updateMany({ where: { id: p.id, status: "PENDING", nextCheckAt: p.nextCheckAt }, data: { nextCheckAt: next } });
    if (!claimed.count) continue;
    const connection = await prisma.paymentConnection.findUnique({ where: { companyId: p.companyId } });
    let answered = !p.reference || !connection;
    if (connection && p.reference) {
      out.checked += 1;
      await checkWithProvider(p, connection).then(() => (answered = true), (e) => prisma.onlinePayment.updateMany({ where: { id: p.id, status: "PENDING" }, data: { lastError: (e as Error).message.slice(0, 500) } }));
    }
    // Only given up on once the provider has been asked and still knows of no payment.
    if (age > GIVE_UP_MS && answered) out.expired += (await prisma.onlinePayment.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "EXPIRED", nextCheckAt: null } })).count;
  }
  return out;
}

/* ── The staff page ──────────────────────────────────────────────────────── */

export async function listPayments(companyId: string, filter: { status?: string }, page: PageRequest) {
  const where = { companyId, ...(filter.status ? { status: filter.status } : {}) };
  const [rows, total, grouped] = await Promise.all([
    prisma.onlinePayment.findMany({ where, orderBy: { createdAt: "desc" }, ...pageArgs(page) }),
    prisma.onlinePayment.count({ where }),
    prisma.onlinePayment.groupBy({ by: ["status"], where: { companyId }, _count: true }),
  ]);
  const [invoices, customers, receipts] = await Promise.all([
    prisma.arInvoice.findMany({ where: { companyId, id: { in: rows.flatMap((r) => r.invoiceId ?? []) } }, select: { id: true, invoiceNumber: true } }),
    prisma.customer.findMany({ where: { companyId, id: { in: rows.flatMap((r) => r.customerId ?? []) } }, select: { id: true, name: true } }),
    prisma.arReceipt.findMany({ where: { companyId, id: { in: rows.flatMap((r) => r.receiptId ?? []) } }, select: { id: true, receiptNumber: true } }),
  ]);
  return {
    ...pageResult(rows.map((r) => ({
      id: r.id, status: r.status, amount: money(r.amount), fee: r.fee == null ? null : money(r.fee), phone: r.phone, reference: r.reference, lastError: r.lastError, createdAt: r.createdAt, confirmedAt: r.confirmedAt,
      invoiceId: r.invoiceId, invoiceNumber: invoices.find((i) => i.id === r.invoiceId)?.invoiceNumber ?? null,
      customerName: customers.find((c) => c.id === r.customerId)?.name ?? null,
      receiptNumber: receipts.find((x) => x.id === r.receiptId)?.receiptNumber ?? null,
    })), total, page),
    counts: Object.fromEntries(grouped.map((g) => [g.status, g._count])) as Record<string, number>,
  };
}

/** Asks the provider now, for a customer who says they paid. */
export async function checkNow(companyId: string, id: string) {
  const payment = await prisma.onlinePayment.findFirst({ where: { id, companyId } });
  if (!payment) throw notFound("Payment");
  const connection = await prisma.paymentConnection.findUnique({ where: { companyId } });
  if (!connection) throw new HttpError(409, "Connect the mobile money account first");
  if (!["PENDING", "EXPIRED", "FAILED"].includes(payment.status)) throw new HttpError(409, "This payment is already confirmed");
  if (!payment.reference) throw new HttpError(409, "Paypack never answered this request, so there is nothing to check. If the customer paid, it will show here as a payment without an invoice");
  try {
    await checkWithProvider(payment, connection);
  } catch (e) {
    throw new HttpError(502, (e as Error).message);
  }
  return prisma.onlinePayment.findUniqueOrThrow({ where: { id }, select: { id: true, status: true } });
}

export const retryBody = z.object({ date: isoDay.optional() });

export async function assignPayment(companyId: string, id: string, invoiceId: string, actor: Actor) {
  const invoice = await prisma.arInvoice.findFirst({ where: { id: invoiceId, companyId, status: "POSTED", currency: "RWF" } });
  if (!invoice) throw new HttpError(400, "invoiceId: Choose a posted RWF invoice");
  const moved = await prisma.onlinePayment.updateMany({ where: { id, companyId, status: "UNMATCHED" }, data: { status: "PAID", invoiceId, customerId: invoice.customerId, nextCheckAt: new Date() } });
  if (!moved.count) throw new HttpError(409, "This payment already has an invoice");
  await audit(companyId, actor, "ASSIGN", id, { invoiceNumber: invoice.invoiceNumber });
  return recordPayment(companyId, id, { actor });
}
