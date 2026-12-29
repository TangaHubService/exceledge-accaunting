/**
 * What the Expenses settings screen switches on beyond the bill form itself: costs tracked by customer, billable
 * expenses waiting to be charged, and purchase orders and remittances emailed to suppliers with the default message.
 */
import { expensePrefs } from "../../lib/company-settings";
import { money } from "../../lib/documents";
import { HttpError } from "../../lib/http";
import { sendMail } from "../../lib/mailer";
import { pdfDate, pdfMoney, renderPdf, type PdfBlock } from "../../lib/pdf";
import { prisma } from "../../lib/prisma";
import { writeAudit } from "../audit/audit.service";
import { parseRecipients } from "../ar/customer-email.service";
import * as print from "../print/print.service";

type Actor = { erpUserId?: number; erpRole?: string; meta?: { ipAddress?: string; userAgent?: string } };

/** Bill lines put on a customer, newest first, with whether each was charged on and on which invoice. */
export async function customerCosts(companyId: string, customerId: string) {
  if (!(await prisma.customer.count({ where: { id: customerId, companyId } }))) throw new HttpError(404, "Customer does not exist");
  const lines = await prisma.apBillLine.findMany({
    where: { customerId, bill: { companyId, status: "POSTED" } },
    include: { bill: { select: { id: true, billNumber: true, billDate: true, currency: true, exchangeRate: true, supplier: { select: { name: true } } } } },
    orderBy: { bill: { billDate: "desc" } },
    take: 500,
  });
  const invoiceIds = [...new Set(lines.map((l) => l.billedInvoiceId).filter(Boolean) as string[])];
  const invoices = invoiceIds.length ? await prisma.arInvoice.findMany({ where: { id: { in: invoiceIds }, status: "POSTED" }, select: { id: true, invoiceNumber: true } }) : [];
  return lines.map((l) => {
    const invoice = invoices.find((i) => i.id === l.billedInvoiceId);
    return {
      lineId: l.id,
      billId: l.bill.id,
      billNumber: l.bill.billNumber,
      billDate: l.bill.billDate,
      supplierName: l.bill.supplier.name,
      description: l.description,
      /** The project code on the line, if it has one */
      project: l.project,
      currency: l.bill.currency,
      amount: money(l.net),
      /** In the functional currency, which is what an invoice line charges by default. */
      amountFunctional: Math.round(money(l.net) * Number(l.bill.exchangeRate) * 100) / 100,
      billable: l.billable,
      invoiceId: invoice?.id ?? null,
      invoiceNumber: invoice?.invoiceNumber ?? null,
    };
  });
}

/** Billable costs for a customer not yet charged on a live invoice. */
export async function unbilledCosts(companyId: string, customerId: string) {
  if (!(await expensePrefs(companyId)).billable) return [];
  return (await customerCosts(companyId, customerId)).filter((c) => c.billable && !c.invoiceId);
}

/* ── Purchase order PDF and supplier emails ─────────────────────────────── */

export async function purchaseOrderPdf(companyId: string, id: string) {
  const [header, doc] = await Promise.all([
    print.companyHeader(companyId),
    prisma.commercialDocument.findFirst({ where: { id, companyId, kind: "PURCHASE_ORDER" }, include: { lines: { orderBy: { lineNumber: "asc" } }, supplier: true } }),
  ]);
  if (!doc) throw new HttpError(404, "Purchase order does not exist");
  const blocks: PdfBlock[] = [
    { kind: "heading", text: `Purchase order ${doc.number}` },
    {
      kind: "pairs",
      rows: [
        ["Date", pdfDate(doc.docDate)],
        ...(doc.dueDate ? ([["Expected by", pdfDate(doc.dueDate)]] as Array<[string, string]>) : []),
        ["Supplier", doc.partyName],
        ...(doc.supplier?.tin ? ([["Supplier TIN", doc.supplier.tin]] as Array<[string, string]>) : []),
        ...(doc.shipTo ? ([["Ship to", doc.shipTo]] as Array<[string, string]>) : []),
        ...(doc.shipVia ? ([["Ship via", doc.shipVia]] as Array<[string, string]>) : []),
      ],
    },
    {
      kind: "table",
      columns: [
        { header: "#", width: 20 },
        { header: "Description", width: 235 },
        { header: "Qty", width: 50, align: "right" },
        { header: "Unit price", width: 80, align: "right" },
        { header: "Tax", width: 50 },
        { header: "Net", width: 80, align: "right" },
      ],
      rows: doc.lines.map((l) => [String(l.lineNumber), l.description, String(Number(l.quantity)), pdfMoney(l.unitPrice), l.taxCode ?? "-", pdfMoney(l.net)]),
    },
    { kind: "pairs", rows: [["Net", pdfMoney(doc.net)], ["Tax", pdfMoney(doc.tax)], [`Total (${doc.currency})`, pdfMoney(doc.total)]] },
    ...(doc.note ? ([{ kind: "space" }, { kind: "text", text: doc.note }] as PdfBlock[]) : []),
  ];
  return { filename: `purchase-order-${doc.number.replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`, pdf: renderPdf({ title: header.name, subtitle: header.subtitle, logo: header.logo, accent: header.accent, blocks, footer: `Purchase order ${doc.number}` }), doc };
}

async function sender(companyId: string) {
  const header = await print.companyHeader(companyId);
  const profile = await prisma.companyProfile.findFirst({ where: { companyId }, select: { businessEmail: true } });
  return { name: header.name, replyTo: profile?.businessEmail ?? undefined };
}

async function recordEmail(companyId: string, actor: Actor, entityType: string, entityId: string, afterJson: object) {
  await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "EMAIL", entityType, entityId, afterJson, ...actor.meta });
}

/** Emails a purchase order to its supplier, with the company's default message unless one is typed. */
export async function emailPurchaseOrder(companyId: string, id: string, input: { to?: string; message?: string }, actor: Actor) {
  const { filename, pdf, doc } = await purchaseOrderPdf(companyId, id);
  if (doc.status === "VOID" || doc.status === "CLOSED" || doc.status === "PENDING_APPROVAL") throw new HttpError(409, `Purchase order ${doc.number} is ${doc.status.toLowerCase().replace(/_/g, " ")} and can't be sent`);
  const to = parseRecipients(input.to || doc.supplier?.email);
  if (!to) throw new Error(`${doc.partyName} has no email address; enter one to send to`);
  const from = await sender(companyId);
  const message = input.message?.trim() || (await expensePrefs(companyId)).message || `Please find attached purchase order ${doc.number}.`;
  const subject = `Purchase order ${doc.number} from ${from.name}`;
  const sent = await sendMail({ companyId, to, replyTo: from.replyTo, fromName: from.name, subject, text: [`Dear ${doc.partyName},`, "", message, "", `Order total: ${doc.currency} ${money(doc.total).toLocaleString("en-US")}`, "", from.name].join("\n"), attachments: [{ filename, content: pdf, contentType: "application/pdf" }] });
  await recordEmail(companyId, actor, "CommercialDocument", doc.id, { kind: "PURCHASE_ORDER", number: doc.number, to, subject });
  return { ...sent, to, subject };
}

/** Emails a bill payment's remittance advice to the supplier, with the default message unless one is typed. */
export async function emailRemittance(companyId: string, paymentId: string, input: { to?: string; message?: string }, actor: Actor) {
  const payment = await prisma.apPayment.findFirst({ where: { id: paymentId, companyId }, include: { supplier: true } });
  if (!payment) throw new HttpError(404, "Payment does not exist");
  if (payment.status === "REVERSED") throw new HttpError(409, `Payment ${payment.paymentNumber} was reversed`);
  const to = parseRecipients(input.to || payment.supplier.email);
  if (!to) throw new Error(`${payment.supplier.name} has no email address; enter one to send to`);
  const from = await sender(companyId);
  const { filename, pdf } = await print.remittancePdf(companyId, paymentId);
  const message = input.message?.trim() || (await expensePrefs(companyId)).message || `Please find attached remittance advice for payment ${payment.paymentNumber}.`;
  const subject = `Payment ${payment.paymentNumber} from ${from.name}`;
  const sent = await sendMail({ companyId, to, replyTo: from.replyTo, fromName: from.name, subject, text: [`Dear ${payment.supplier.contactPerson || payment.supplier.name},`, "", message, "", from.name].join("\n"), attachments: [{ filename, content: pdf, contentType: "application/pdf" }] });
  await recordEmail(companyId, actor, "ApPayment", payment.id, { kind: "REMITTANCE", number: payment.paymentNumber, to, subject });
  return { ...sent, to, subject };
}
