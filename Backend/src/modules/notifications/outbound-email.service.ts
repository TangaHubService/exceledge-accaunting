/**
 * Emails sent in the background to customers and report readers. A document that posts never waits for the mail
 * server: the email is queued in the same transaction, tried up to six times, and a failure stays visible under
 * Emails, where it can be sent again.
 */
import type { AccountingCapability } from "@exceledge/accounting-domain";
import type { OutboundEmail, Prisma } from "@prisma/client";
import { type Actor, HttpError, notFound } from "../../lib/http";
import { prisma } from "../../lib/prisma";
import { writeAudit } from "../audit/audit.service";
import { notify } from "./notification.service";

export const MAX_OUTBOUND_ATTEMPTS = 6;

/** Sends one queued email and returns who it went to. Each kind registers its own, so this file knows no documents. */
type Sender = (companyId: string, entityId: string, options: Record<string, unknown>, recipients: string | null) => Promise<{ to: string }>;
/** What a person needs to send this kind again, when managing sales is not enough. */
type Needs = (options: Record<string, unknown>) => AccountingCapability;
const senders = new Map<string, { send: Sender; needs?: Needs }>();
export const registerSender = (kind: string, send: Sender, needs?: Needs) => void senders.set(kind, { send, needs });

export function queueEmail(companyId: string, input: { kind: string; entityId: string; title: string; recipients?: string | null; options?: Prisma.InputJsonValue }, actor: Actor) {
  return prisma.outboundEmail.create({ data: { companyId, kind: input.kind, entityId: input.entityId, title: input.title, recipients: input.recipients || null, options: input.options, createdByErpUserId: actor.erpUserId } });
}

async function deliver(row: OutboundEmail, now: Date) {
  const attempts = row.attempts + 1;
  const send = senders.get(row.kind)?.send;
  try {
    if (!send) throw new Error(`Nothing sends ${row.kind} emails`);
    const { to } = await send(row.companyId, row.entityId, (row.options ?? {}) as Record<string, unknown>, row.recipients);
    await prisma.outboundEmail.update({ where: { id: row.id }, data: { status: "SENT", attempts, lastError: null, sentAt: now, recipients: to } });
    return "sent" as const;
  } catch (e) {
    const message = (e as Error).message.slice(0, 500);
    // A mail server hiccup is worth another try; a refusal such as "no email address" will not change by itself.
    const err = e as Error & { responseCode?: number; code?: string };
    const temporary = Boolean(err.responseCode || (typeof err.code === "string" && /^E[A-Z]+$/.test(err.code)));
    const failed = !temporary || attempts >= MAX_OUTBOUND_ATTEMPTS;
    await prisma.outboundEmail.update({ where: { id: row.id }, data: { attempts, lastError: message, status: failed ? "FAILED" : "PENDING", nextAttemptAt: new Date(now.getTime() + Math.min(2 ** attempts, 360) * 60_000) } });
    if (failed) await notify({ companyId: row.companyId, title: `${row.title} was not emailed`, body: message, severity: "WARNING", entityType: "OutboundEmail", entityId: row.id });
    return failed ? ("failed" as const) : ("retry" as const);
  }
}

/** Sends what is due. Each row is claimed first, so two servers can't send the same email. */
export async function deliverOutboundEmails(now = new Date(), limit = 50) {
  const out = { sent: 0, failed: 0, retry: 0 };
  const due = await prisma.outboundEmail.findMany({ where: { status: "PENDING", nextAttemptAt: { lte: now } }, orderBy: { nextAttemptAt: "asc" }, take: limit });
  for (const row of due) {
    const claimed = await prisma.outboundEmail.updateMany({ where: { id: row.id, status: "PENDING", nextAttemptAt: row.nextAttemptAt }, data: { nextAttemptAt: new Date(now.getTime() + 10 * 60_000) } });
    if (claimed.count) out[await deliver(row, now)] += 1;
  }
  return out;
}

export async function listOutboundEmails(companyId: string, filter: { status?: string; page: number; pageSize: number }) {
  const where = { companyId, ...(filter.status ? { status: filter.status } : {}) };
  const [rows, total, grouped] = await Promise.all([
    prisma.outboundEmail.findMany({ where, orderBy: { createdAt: "desc" }, skip: (filter.page - 1) * filter.pageSize, take: filter.pageSize }),
    prisma.outboundEmail.count({ where }),
    prisma.outboundEmail.groupBy({ by: ["status"], where: { companyId }, _count: true }),
  ]);
  return {
    rows: rows.map(({ id, kind, entityId, title, recipients, status, attempts, nextAttemptAt, lastError, sentAt, createdAt }) => ({ id, kind, entityId, title, recipients, status, attempts, nextAttemptAt, lastError, sentAt, createdAt })),
    total,
    page: filter.page,
    pageSize: filter.pageSize,
    pageCount: Math.max(1, Math.ceil(total / filter.pageSize)),
    counts: Object.fromEntries(grouped.map((g) => [g.status, g._count])) as Record<string, number>,
  };
}

/** Puts a failed email back in the queue, to a corrected address if one is given. */
export async function resendEmail(companyId: string, id: string, input: { to?: string }, actor: Actor, can: (c: AccountingCapability) => boolean) {
  const row = await prisma.outboundEmail.findFirst({ where: { id, companyId } });
  if (!row) throw notFound("Email");
  const needs = senders.get(row.kind)?.needs?.((row.options ?? {}) as Record<string, unknown>);
  if (needs && !can(needs)) throw new HttpError(403, `Missing capability: ${needs}`);
  const moved = await prisma.outboundEmail.updateMany({ where: { id, status: "FAILED" }, data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null, ...(input.to ? { recipients: input.to } : {}) } });
  if (!moved.count) throw new HttpError(409, row.status === "SENT" ? "This email was already sent" : "This email is already waiting to be sent");
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "RESEND", entityType: "OutboundEmail", entityId: id, afterJson: { title: row.title, to: input.to ?? row.recipients }, ...actor.meta });
  return { id, status: "PENDING" };
}

