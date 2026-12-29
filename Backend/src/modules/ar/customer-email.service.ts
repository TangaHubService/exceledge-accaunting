/**
 * Emails customers their invoices, statements and payment reminders through the configured SMTP server
 * (nodemailer), with the document attached as a PDF. Every send is recorded on the customer's activity.
 */
import { payLinkFor } from "../payments/online-payments.service";
import { prisma } from "../../lib/prisma";
import { mailConfigured, sendMail } from "../../lib/mailer";
import { money } from "../../lib/documents";
import { writeAudit } from "../audit/audit.service";
import * as print from "../print/print.service";
import { getInvoice } from "./ar.service";
import { companySettings, salesPrefs } from "../../lib/company-settings";
import { registerSender } from "../notifications/outbound-email.service";
import { invoiceLink } from "./sales-settings.service";

type Actor = { erpUserId?: number; erpRole?: string; meta?: { ipAddress?: string; userAgent?: string } };

const fmt = (n: number, currency: string) => `${currency} ${n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** Splits "a@x.rw, b@y.rw" and checks each address. */
export function parseRecipients(value: string | undefined | null, label = "recipient") {
  const list = (value ?? "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  for (const a of list) if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a)) throw new Error(`${a} isn't a valid ${label} email address`);
  if (list.length > 10) throw new Error("Send to at most 10 addresses at a time");
  return list.join(", ");
}

export async function senderFor(companyId: string) {
  const header = await print.companyHeader(companyId);
  const [profile, contact] = await Promise.all([prisma.companyProfile.findFirst({ where: { companyId }, select: { businessEmail: true } }), companySettings(companyId, "company-contact")]);
  return { name: header.name, replyTo: (typeof contact.email === "string" && contact.email.trim()) || profile?.businessEmail || undefined };
}

async function record(companyId: string, customerId: string, actor: Actor, what: { kind: string; documentNumber?: string; to: string; subject: string }) {
  await writeAudit({
    companyId,
    erpUserId: actor.erpUserId ?? 0,
    erpRole: actor.erpRole,
    action: "EMAIL",
    entityType: "Customer",
    entityId: customerId,
    afterJson: what,
    ...actor.meta,
  });
}

/** The message the company set for its sales forms, if any. */
async function defaultMessage(companyId: string) {
  const row = await prisma.workspaceRecord.findFirst({ where: { companyId, collection: "settings", recordId: "sales-messages", ownerErpUserId: 0 } });
  const text = (row?.data as { values?: { email?: unknown } } | null)?.values?.email;
  return typeof text === "string" ? text.trim().slice(0, 4000) : "";
}

export function emailStatus() {
  return { configured: mailConfigured() };
}

export async function emailInvoice(
  companyId: string,
  invoiceId: string,
  input: { to?: string; cc?: string; subject?: string; message?: string; reminder?: boolean },
  actor: Actor,
) {
  const invoice = await getInvoice(companyId, invoiceId);
  if (invoice.status !== "POSTED") throw new Error(`Invoice ${invoice.invoiceNumber} is void and can't be sent`);
  const to = parseRecipients(input.to || invoice.customer.email);
  if (!to) throw new Error(`${invoice.customer.name} has no email address; enter one to send to`);
  const cc = parseRecipients(input.cc, "cc");
  const sender = await senderFor(companyId);
  const outstanding = invoice.outstanding;
  const currency = invoice.currency;
  const overdueDays = Math.floor((Date.now() - invoice.dueDate.getTime()) / 86_400_000);
  const reminder = Boolean(input.reminder);
  // Sales settings, Online delivery: a PDF attachment (the default), a link the customer opens, or both.
  const format = (await salesPrefs(companyId)).emailFormat;
  const withLink = format !== "PDF attachment";
  const withPdf = format !== "Link only";
  if (reminder && outstanding <= 0.005) throw new Error(`Invoice ${invoice.invoiceNumber} is paid; there's nothing to remind about`);
  const subject =
    input.subject?.trim() ||
    (reminder ? `Payment reminder: invoice ${invoice.invoiceNumber} from ${sender.name}` : `Invoice ${invoice.invoiceNumber} from ${sender.name}`);
  const intro = reminder
    ? `This is a friendly reminder that invoice ${invoice.invoiceNumber} dated ${day(invoice.invoiceDate)} was due on ${day(invoice.dueDate)}${overdueDays > 0 ? ` and is now ${overdueDays} day${overdueDays === 1 ? "" : "s"} overdue` : ""}.`
    : `Please find attached invoice ${invoice.invoiceNumber} dated ${day(invoice.invoiceDate)}.`;
  const payUrl = await payLinkFor(invoice);
  const text = [
    `Dear ${invoice.customer.contactPerson || invoice.customer.name},`,
    "",
    input.message?.trim() || (reminder ? "" : await defaultMessage(companyId)) || intro,
    "",
    `Invoice total: ${fmt(money(invoice.gross), currency)}`,
    `Balance due: ${fmt(outstanding, currency)}`,
    `Due date: ${day(invoice.dueDate)}`,
    "",
    ...(withLink ? [`View or download the invoice: ${invoiceLink(invoice.id)}`, ""] : []),
    ...(payUrl ? [`Pay with mobile money: ${payUrl}`, ""] : []),
    reminder ? "If you have already paid, please ignore this message and accept our thanks." : "Thank you for your business.",
    "",
    sender.name,
  ].join("\n");
  const pdf = withPdf ? await print.invoicePdf(companyId, invoiceId) : null;
  const sent = await sendMail({ companyId, to, cc, replyTo: sender.replyTo, fromName: sender.name, subject, text, attachments: pdf ? [{ filename: pdf.filename, content: pdf.pdf, contentType: "application/pdf" }] : [] });
  // Sent, so it leaves the "send later" list.
  if (!reminder) await prisma.arInvoice.updateMany({ where: { id: invoice.id, companyId }, data: { deliveryStatus: "SENT" } });
  await record(companyId, invoice.customerId, actor, { kind: reminder ? "REMINDER" : "INVOICE", documentNumber: invoice.invoiceNumber, to, subject });
  return { ...sent, to, subject };
}

registerSender("INVOICE", async (companyId, invoiceId, _options, recipients) => {
  const sent = await emailInvoice(companyId, invoiceId, { to: recipients ?? undefined }, { erpUserId: 0, erpRole: "SYSTEM" });
  return { to: sent.to };
});

export async function emailStatement(companyId: string, customerId: string, input: { to?: string; cc?: string; from?: string; toDate?: string; message?: string }, actor: Actor) {
  const customer = await prisma.customer.findFirst({ where: { id: customerId, companyId } });
  if (!customer) throw new Error("Customer does not exist");
  const to = parseRecipients(input.to || customer.email);
  if (!to) throw new Error(`${customer.name} has no email address; enter one to send to`);
  const cc = parseRecipients(input.cc, "cc");
  const sender = await senderFor(companyId);
  const pdf = await print.customerStatementPdf(companyId, customerId, input.from, input.toDate);
  const balance = money(customer.balance);
  const subject = `Statement of account from ${sender.name}`;
  const text = [
    `Dear ${customer.contactPerson || customer.name},`,
    "",
    input.message?.trim() || "Please find attached your statement of account.",
    "",
    `Balance ${balance < 0 ? "in your favour" : "due"}: ${fmt(Math.abs(balance), customer.currency)}`,
    "",
    "Please contact us if anything on the statement doesn't match your records.",
    "",
    sender.name,
  ].join("\n");
  const sent = await sendMail({ companyId, to, cc, replyTo: sender.replyTo, fromName: sender.name, subject, text, attachments: [{ filename: pdf.filename, content: pdf.pdf, contentType: "application/pdf" }] });
  await record(companyId, customer.id, actor, { kind: "STATEMENT", to, subject });
  return { ...sent, to, subject };
}

/** A plain test message, to check the SMTP settings. */
export async function sendTestEmail(companyId: string, to: string, actor: Actor) {
  const address = parseRecipients(to);
  if (!address) throw new Error("Enter an email address");
  const sender = await senderFor(companyId);
  const sent = await sendMail({ companyId,
    to: address,
    fromName: sender.name,
    replyTo: sender.replyTo,
    subject: `Test email from ${sender.name}`,
    text: `This is a test email from Excel Edge Accounting.\n\nIf you can read this, invoices, statements and payment reminders can be emailed to customers.\n\n${sender.name}`,
  });
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "EMAIL_TEST", entityType: "Company", entityId: companyId, afterJson: { to: address }, ...actor.meta });
  return { ...sent, to: address };
}
