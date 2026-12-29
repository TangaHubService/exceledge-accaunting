/**
 * Reports emailed on a schedule. The daily work queues one email for each schedule that is due; the email outbox
 * builds the report and sends it, tries again if the mail server is down, and shows a failure under Emails sent.
 */
import type { AccountingCapability } from "@exceledge/accounting-domain";
import type { ReportSchedule } from "@prisma/client";
import { z } from "zod";
import { type Actor, HttpError, isoDay, notFound, optionalText } from "../../lib/http";
import { mailConfigured, sendMail } from "../../lib/mailer";
import { inTransaction, prisma } from "../../lib/prisma";
import { EXPORT_FORMATS, type ExportFormat, type ReportDocument, renderReport } from "../../lib/report-export";
import { ageingReport as apAgeing, withholdingReport } from "../ap/ap.service";
import { ageingReport as arAgeing } from "../ar/ar.service";
import { parseRecipients, senderFor } from "../ar/customer-email.service";
import { writeAudit } from "../audit/audit.service";
import { notify } from "../notifications/notification.service";
import { queueEmail, registerSender } from "../notifications/outbound-email.service";
import { vatReport } from "../tax/tax.service";
import { getStatements, getTrialBalance } from "./books.service";
import { detailReport, detailReportSlugs } from "./detail-reports.service";
import { occurrence } from "./recurring-templates.service";
import * as docs from "./report-documents";

const DAY = 86_400_000;
type Can = (capability: AccountingCapability) => boolean;
type Period = { from: string; to: string };
type Emailed = { name: string; needs: AccountingCapability; build: (companyId: string, p: Period) => Promise<ReportDocument> };

const start = (d: string) => new Date(`${d}T00:00:00.000Z`);
const end = (d: string) => new Date(`${d}T23:59:59.999Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

const statement = (name: string, parts: docs.StatementPart[]): Emailed => ({
  name,
  needs: "report:view",
  build: async (companyId, p) => docs.statementsDocument(companyId, await getStatements(companyId, end(p.to), { from: start(p.from) }), parts),
});

const REPORTS: Record<string, Emailed> = {
  "profit-and-loss": statement("Profit and loss", ["income"]),
  "balance-sheet": statement("Balance sheet", ["position"]),
  "cash-flow": statement("Statement of cash flows", ["cashflow"]),
  "financial-statements": statement("Full financial statements", [...docs.STATEMENT_PARTS]),
  "trial-balance": { name: "Trial balance", needs: "report:view", build: async (companyId, p) => docs.trialBalanceDocument(companyId, await getTrialBalance(companyId, { mode: "STANDARD", asOf: end(p.to) }), end(p.to)) },
  "receivables-ageing": { name: "Who owes you", needs: "ar:view", build: async (companyId, p) => docs.ageingDocument(companyId, "ar", await arAgeing(companyId, p.to)) },
  "payables-ageing": { name: "Who you owe", needs: "ap:view", build: async (companyId, p) => docs.ageingDocument(companyId, "ap", await apAgeing(companyId, p.to)) },
  vat: { name: "VAT report", needs: "tax:view", build: async (companyId, p) => docs.vatDocument(companyId, await vatReport(companyId, p.from, p.to)) },
  "withholding-tax": { name: "Withholding tax", needs: "ap:view", build: async (companyId, p) => docs.withholdingDocument(companyId, await withholdingReport(companyId, p.from, p.to)) },
};
for (const slug of detailReportSlugs()) {
  const report = detailReport(slug)!;
  const words = slug.replace(/-/g, " ");
  const name = words[0].toUpperCase() + words.slice(1);
  REPORTS[slug] = { name, needs: report.needs, build: async (companyId, p) => docs.detailDocument(companyId, name, await report.run(companyId, { from: start(p.from), to: end(p.to) }), start(p.from), end(p.to)) };
}
const reportOf = (slug: string) => (Object.prototype.hasOwnProperty.call(REPORTS, slug) ? REPORTS[slug] : undefined);

/** The same reports for the assistant, limited to the ones this person may open. */
export const reportsFor = (can: Can) => Object.entries(REPORTS).filter(([, r]) => can(r.needs)).map(([id, r]) => ({ id, name: r.name }));
export async function buildReport(companyId: string, id: string, period: Period, can: Can) {
  const report = reportOf(id);
  if (!report || !can(report.needs)) throw new HttpError(403, "You can't open that report");
  return { name: report.name, document: await report.build(companyId, period) };
}

export const PERIODS = {
  YESTERDAY: "The day before",
  LAST_WEEK: "The last 7 days",
  THIS_MONTH: "This month so far",
  LAST_MONTH: "The month before",
  LAST_QUARTER: "The quarter before",
  YEAR_TO_DATE: "This year so far",
  LAST_YEAR: "The year before",
} as const;
type PeriodKey = keyof typeof PERIODS;

/** The dates a report covers when it is sent on `on`. A period "so far" ends the day before, when that day is complete. */
export function periodFor(key: PeriodKey, on: Date): Period {
  const [y, m] = [on.getUTCFullYear(), on.getUTCMonth()];
  const at = (year: number, month: number, d: number) => iso(new Date(Date.UTC(year, month, d)));
  const before = new Date(on.getTime() - DAY);
  switch (key) {
    case "YESTERDAY":
      return { from: iso(before), to: iso(before) };
    case "LAST_WEEK":
      return { from: iso(new Date(on.getTime() - 7 * DAY)), to: iso(before) };
    case "THIS_MONTH":
      return { from: at(before.getUTCFullYear(), before.getUTCMonth(), 1), to: iso(before) };
    case "LAST_MONTH":
      return { from: at(y, m - 1, 1), to: at(y, m, 0) };
    case "LAST_QUARTER": {
      const q = Math.floor(m / 3) * 3;
      return { from: at(y, q - 3, 1), to: at(y, q, 0) };
    }
    case "YEAR_TO_DATE":
      return { from: at(before.getUTCFullYear(), 0, 1), to: iso(before) };
    case "LAST_YEAR":
      return { from: at(y - 1, 0, 1), to: at(y - 1, 11, 31) };
  }
}

const emails = z.string().trim().min(1, "Enter at least one email address").max(1000).transform((v, ctx) => {
  try {
    return parseRecipients(v);
  } catch (e) {
    ctx.addIssue({ code: "custom", message: (e as Error).message });
    return z.NEVER;
  }
});

export const scheduleBody = z.object({
  report: z.string().refine((r) => !!reportOf(r), "Choose a report"),
  period: z.enum(Object.keys(PERIODS) as [PeriodKey, ...PeriodKey[]], "Choose the dates the report covers"),
  format: z.enum(EXPORT_FORMATS),
  recipients: emails,
  message: optionalText(1000),
  interval: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]),
  every: z.number().int().min(1).max(99).default(1),
  startDate: isoDay,
  isActive: z.boolean().default(true),
});
export type ScheduleInput = z.infer<typeof scheduleBody>;

/** Reports go out later without a person, so whoever sets one up must be allowed to see it now. */
function assertMay(report: string, can: Can) {
  const needs = reportOf(report)?.needs ?? "report:view";
  if (!can(needs)) throw new HttpError(403, `Missing capability: ${needs}`);
}

export const scheduleOptions = (can: Can) => ({
  reports: Object.entries(REPORTS).filter(([, r]) => can(r.needs)).map(([id, r]) => ({ id, name: r.name })).sort((a, b) => a.name.localeCompare(b.name)),
  periods: Object.entries(PERIODS).map(([id, name]) => ({ id, name })),
  emailReady: mailConfigured(),
});

export async function listSchedules(companyId: string, can: Can) {
  const rows = await prisma.reportSchedule.findMany({ where: { companyId }, orderBy: { createdAt: "desc" } });
  const shown = rows.filter((r) => can(reportOf(r.report)?.needs ?? "report:view"));
  const sent = await prisma.outboundEmail.findMany({ where: { companyId, kind: "REPORT", entityId: { in: shown.map((r) => r.id) } }, orderBy: [{ entityId: "asc" }, { createdAt: "desc" }], distinct: ["entityId"], select: { entityId: true, status: true, sentAt: true, lastError: true } });
  const last = new Map(sent.map(({ entityId, ...s }) => [entityId, s]));
  return shown.map((r) => ({ ...r, last: last.get(r.id) ?? null }));
}

async function load(companyId: string, id: string) {
  const row = await prisma.reportSchedule.findFirst({ where: { id, companyId } });
  if (!row) throw notFound("Scheduled report");
  return row;
}

const log = (companyId: string, actor: Actor, action: string, id: string, before: unknown, after: unknown) =>
  writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action, entityType: "ReportSchedule", entityId: id, beforeJson: before ?? undefined, afterJson: after ?? undefined, ...actor.meta });
const brief = (r: ReportSchedule) => ({ report: r.report, period: r.period, format: r.format, recipients: r.recipients, interval: r.interval, every: r.every, startDate: iso(r.startDate), isActive: r.isActive });

/** The first date on or after `from`, counted from the start date so a 31st stays a month end. */
function firstFrom(s: { startDate: Date; interval: string; every: number }, from: Date) {
  let n = 0;
  while (occurrence(s.startDate, s.interval, s.every, n) < from) n += 1;
  return n;
}
const today = (now = new Date()) => start(iso(now));

function fields(input: ScheduleInput) {
  const startDate = start(input.startDate.slice(0, 10));
  if (Number.isNaN(startDate.getTime())) throw new HttpError(400, "Enter a real start date");
  return { ...input, startDate, name: reportOf(input.report)!.name };
}

export async function createSchedule(companyId: string, input: ScheduleInput, actor: Actor, can: Can) {
  assertMay(input.report, can);
  const data = fields(input);
  if (data.startDate < today()) throw new HttpError(400, "The first email can't be in the past");
  const row = await prisma.reportSchedule.create({ data: { ...data, companyId, nextDate: data.startDate, createdByErpUserId: actor.erpUserId } });
  await log(companyId, actor, "CREATE", row.id, null, brief(row));
  return row;
}

export async function updateSchedule(companyId: string, id: string, input: ScheduleInput, actor: Actor, can: Can) {
  const before = await load(companyId, id);
  assertMay(before.report, can);
  assertMay(input.report, can);
  const data = fields(input);
  // Never sends again for a date that already went out, nor for dates missed while it was off.
  const from = new Date(Math.max(today().getTime(), before.previousDate ? before.previousDate.getTime() + DAY : 0));
  const done = firstFrom(data, from);
  const row = await prisma.reportSchedule.update({ where: { id }, data: { ...data, createdByErpUserId: actor.erpUserId, occurrences: done, nextDate: occurrence(data.startDate, data.interval, data.every, done) } });
  await log(companyId, actor, "UPDATE", id, brief(before), brief(row));
  return row;
}

export async function deleteSchedule(companyId: string, id: string, actor: Actor, can: Can) {
  const row = await load(companyId, id);
  assertMay(row.report, can);
  await prisma.reportSchedule.delete({ where: { id } });
  // Nothing may go out after someone stops it.
  await prisma.outboundEmail.updateMany({ where: { companyId, kind: "REPORT", entityId: id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "CANCELLED" } });
  await log(companyId, actor, "DELETE", id, brief(row), null);
  return { deleted: true };
}

/**
 * Stops the schedules a person set up that they may no longer see, after their access changed here. Someone with
 * access can save a stopped schedule again, and it is then theirs.
 */
export async function stopSchedulesOf(companyId: string, erpUserId: number, can: Can, actor: Actor) {
  const rows = await prisma.reportSchedule.findMany({ where: { companyId, createdByErpUserId: erpUserId, isActive: true } });
  for (const row of rows.filter((r) => !can(reportOf(r.report)?.needs ?? "report:view"))) {
    await inTransaction(async () => {
      const stopped = await prisma.reportSchedule.update({ where: { id: row.id }, data: { isActive: false } });
      await prisma.outboundEmail.updateMany({ where: { companyId, kind: "REPORT", entityId: row.id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "CANCELLED" } });
      await log(companyId, actor, "UPDATE", row.id, brief(row), brief(stopped));
      await notify({ companyId, title: `${row.name} is no longer emailed`, body: "The person who scheduled it can't open this report any more. To send it again, open Scheduled reports, edit it and turn it on.", severity: "WARNING", entityType: "ReportSchedule", entityId: row.id });
    });
  }
}

const queue = (row: ReportSchedule, on: Date, actor: Actor) => {
  const p = periodFor(row.period as PeriodKey, on);
  return queueEmail(row.companyId, { kind: "REPORT", entityId: row.id, title: `${row.name}, ${p.from} to ${p.to}`, recipients: row.recipients, options: { report: row.report, format: row.format, message: row.message, ...p } }, actor);
};

/** "Send now": one email with today's dates, without touching the schedule. */
export async function sendNow(companyId: string, id: string, actor: Actor, can: Can) {
  const row = await load(companyId, id);
  assertMay(row.report, can);
  if (!mailConfigured()) throw new HttpError(503, "Email isn't set up on the server yet");
  const email = await queue(row, today(), actor);
  await log(companyId, actor, "SEND", id, null, { title: email.title, recipients: row.recipients });
  return { id: email.id, title: email.title };
}

/** Queues what is due. After time offline only the latest missed date is sent, not one email for each. */
export async function runReportSchedules(companyId: string, now = new Date()) {
  const due = await prisma.reportSchedule.findMany({ where: { companyId, isActive: true, nextDate: { lte: now } } });
  let queued = 0;
  for (const row of due) {
    const next = firstFrom(row, new Date(today(now).getTime() + DAY));
    const date = occurrence(row.startDate, row.interval, row.every, next - 1);
    await inTransaction(async () => {
      const moved = await prisma.reportSchedule.updateMany({
        where: { id: row.id, isActive: true, nextDate: row.nextDate },
        data: { occurrences: next, previousDate: date, nextDate: occurrence(row.startDate, row.interval, row.every, next) },
      });
      if (!moved.count) return;
      await queue(row, date, { erpUserId: 0, erpRole: "SYSTEM" });
      queued += 1;
    });
  }
  return { queued };
}

registerSender(
  "REPORT",
  async (companyId, id, options, recipients) => {
    const o = options as { report: string; format: ExportFormat; message?: string | null } & Period;
    const report = reportOf(o.report);
    if (!report) throw new Error("This report is no longer available");
    const to = parseRecipients(recipients);
    if (!to) throw new Error("No email address to send to");
    const [sender, file] = [await senderFor(companyId), await renderReport(await report.build(companyId, o), o.format)];
    const subject = `${report.name} from ${sender.name}, ${o.from} to ${o.to}`;
    const text = ["Hello,", "", o.message || `Please find attached: ${report.name}, ${o.from} to ${o.to}.`, "", "This report is sent on a schedule. It shows the books as they were when this email was sent.", "", sender.name].join("\n");
    await sendMail({ companyId, to, replyTo: sender.replyTo, fromName: sender.name, subject, text, attachments: [file] });
    await log(companyId, { erpUserId: 0, erpRole: "SYSTEM" }, "EMAIL", id, null, { subject, to });
    return { to };
  },
  (options) => reportOf(String(options.report))?.needs ?? "report:view",
);
