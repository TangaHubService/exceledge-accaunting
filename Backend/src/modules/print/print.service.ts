import { roundMoney } from "@exceledge/accounting-domain";
import { prisma } from "../../lib/prisma";
import { savedLogo } from "../../lib/jpeg";
import { pdfDate, pdfMoney, renderPdf, type PdfBlock } from "../../lib/pdf";
import { companySettings, salesPrefs } from "../../lib/company-settings";
import { functionalCurrencyOf, money } from "../../lib/documents";
import { agedBalances } from "../books/ageing.service";
import { printedFields } from "../workspace/custom-fields.service";
import * as ar from "../ar/ar.service";
import * as ap from "../ap/ap.service";

export type PrintedDocument = { filename: string; pdf: Buffer };

/** The issuing company's name, identifiers, logo and colour for a document header. Customers see the contact details chosen for them. */
export async function companyHeader(companyId: string, forCustomer = false) {
  const [company, style, contact] = await Promise.all([
    prisma.company.findUnique({ where: { id: companyId }, include: { profile: true } }),
    companySettings(companyId, "form-style"),
    forCustomer ? companySettings(companyId, "company-contact") : ({} as Record<string, unknown>),
  ]);
  const chosen = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
  const p = company?.profile;
  const name = p?.registeredName || p?.tradingName || company?.name || "Company";
  const details = [
    p?.taxIdentificationNumber ? `TIN ${p.taxIdentificationNumber}` : "",
    chosen(contact.address) || p?.operatingAddress || p?.registeredAddress || "",
    p?.telephone || "",
    chosen(contact.email) || p?.businessEmail || "",
  ].filter(Boolean);
  return { name, subtitle: details.join("  |  "), logo: savedLogo(p?.logoUrl), accent: chosen(style.color) || undefined };
}

/** Wording the company chose for its invoices; anything unset keeps the standard form. */
export async function formStyle(companyId: string) {
  const rows = await prisma.workspaceRecord.findMany({ where: { companyId, collection: "settings", recordId: { in: ["form-style", "sales-payments"] }, ownerErpUserId: 0 } });
  const v = (id: string) => ((rows.find((r) => r.recordId === id)?.data as { values?: Record<string, unknown> } | null)?.values ?? {}) as Record<string, unknown>;
  const text = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const style = v("form-style");
  return { heading: text(style.heading, 40) || "Invoice", message: text(style.message, 500), footer: text(style.footer, 120), hideDiscount: style.hideDiscount === true, hideCustomerTin: style.hideCustomerTin === true, instructions: text(v("sales-payments").instructions, 1000) };
}

const safeName = (text: string) => text.replace(/[^A-Za-z0-9._-]+/g, "-");

export async function invoicePdf(companyId: string, invoiceId: string): Promise<PrintedDocument> {
  const [header, invoice, style, custom] = await Promise.all([companyHeader(companyId, true), ar.getInvoice(companyId, invoiceId), formStyle(companyId), printedFields(companyId, "ArInvoice", invoiceId)]);
  // A column is only left out when it has nothing to say.
  const hideDiscount = style.hideDiscount && !invoice.lines.some((l) => money(l.discount));
  const c = invoice.customer;
  const blocks: PdfBlock[] = [
    { kind: "heading", text: `${invoice.status === "REVERSED" ? "VOID " : ""}${style.heading} ${invoice.invoiceNumber}` },
    {
      kind: "pairs",
      rows: [
        ["Invoice date", pdfDate(invoice.invoiceDate)],
        ["Due date", pdfDate(invoice.dueDate)],
        ["Customer", `${c.name} (${c.code})`],
        ...(c.tin && !style.hideCustomerTin ? ([["Customer TIN", c.tin]] as Array<[string, string]>) : []),
        ...(c.physicalAddress ? ([["Address", c.physicalAddress]] as Array<[string, string]>) : []),
        ...(invoice.shipTo ? ([["Ship to", invoice.shipTo]] as Array<[string, string]>) : []),
        ...(invoice.shipVia ? ([["Ship via", invoice.shipVia]] as Array<[string, string]>) : []),
        ...(invoice.shipDate ? ([["Ship date", pdfDate(invoice.shipDate)]] as Array<[string, string]>) : []),
        ...custom,
      ],
    },
  ];
  if (invoice.lines.length) {
    blocks.push({
      kind: "table",
      columns: [
        { header: "#", width: 20 },
        { header: "Description", width: hideDiscount ? 240 : 180 },
        { header: "Qty", width: 45, align: "right" },
        { header: "Unit price", width: 70, align: "right" },
        ...(hideDiscount ? [] : [{ header: "Discount", width: 60, align: "right" as const }]),
        { header: "Tax", width: 50 },
        { header: "Net", width: 75, align: "right" },
      ],
      rows: invoice.lines.map((l) => [
        String(l.lineNumber),
        l.description,
        String(Number(l.quantity)),
        pdfMoney(l.unitPrice),
        ...(hideDiscount ? [] : [pdfMoney(l.discount)]),
        l.taxCode ? `${l.taxCode} ${Number(l.taxRate)}%` : "-",
        pdfMoney(l.net),
      ]),
    });
  } else if (invoice.description) {
    blocks.push({ kind: "text", text: invoice.description });
  }
  blocks.push({
    kind: "pairs",
    rows: [
      ["Net", pdfMoney(invoice.net)],
      ...(money(invoice.discount) ? ([["Discount", pdfMoney(invoice.discount)]] as Array<[string, string]>) : []),
      ["Tax", pdfMoney(invoice.tax)],
      [`Total (${invoice.currency})`, pdfMoney(invoice.gross)],
      ["Paid and credited", pdfMoney(money(invoice.amountPaid) + money(invoice.amountCredited))],
      ["Balance due", pdfMoney(invoice.outstanding)],
    ],
  });
  if (invoice.estimateId) blocks.push(...(await progressBlocks(companyId, invoice)));
  if (style.instructions) blocks.push({ kind: "space" }, { kind: "text", text: "How to pay", bold: true }, { kind: "text", text: style.instructions });
  if (style.message) blocks.push({ kind: "space" }, { kind: "text", text: style.message });
  const pdf = renderPdf({ title: header.name, subtitle: header.subtitle, logo: header.logo, accent: header.accent, blocks, footer: [`Invoice ${invoice.invoiceNumber}`, style.footer].filter(Boolean).join("  |  ") });
  return { filename: `${safeName(invoice.invoiceNumber)}.pdf`, pdf };
}

function statementBlocks(
  party: { name: string; code: string; tin?: string | null },
  s: {
    from: string;
    to: string;
    openingBalance: number;
    closingBalance: number;
    entries: Array<{ entryDate: Date; docType: string; docNumber: string | null; description: string | null; debit: number; credit: number; balance: number }>;
  },
  label: string,
): PdfBlock[] {
  return [
    { kind: "heading", text: `${label} ${s.from} to ${s.to}` },
    {
      kind: "pairs",
      rows: [
        [label.startsWith("Customer") ? "Customer" : "Supplier", `${party.name} (${party.code})`],
        ...(party.tin ? ([["TIN", party.tin]] as Array<[string, string]>) : []),
        ["Balance brought forward", pdfMoney(s.openingBalance)],
      ],
    },
    {
      kind: "table",
      columns: [
        { header: "Date", width: 60 },
        { header: "Type", width: 70 },
        { header: "Number", width: 80 },
        { header: "Description", width: 140 },
        { header: "Debit", width: 70, align: "right" },
        { header: "Credit", width: 70, align: "right" },
        { header: "Balance", width: 75, align: "right" },
      ],
      rows: s.entries.map((e) => [
        pdfDate(e.entryDate),
        e.docType.replace(/_/g, " ").toLowerCase(),
        e.docNumber ?? "",
        e.description ?? "",
        e.debit ? pdfMoney(e.debit) : "",
        e.credit ? pdfMoney(e.credit) : "",
        pdfMoney(e.balance),
      ]),
      totals: ["", "", "", "Closing balance", "", "", pdfMoney(s.closingBalance)],
    },
  ];
}

/**
 * Where a progress invoice leaves the estimate: each line's billed share before it, on it, and still to bill. Lines
 * fully billed before this invoice are listed only when Sales settings ask for completed lines.
 */
async function progressBlocks(companyId: string, invoice: { id: string; estimateId: string | null; createdAt: Date }): Promise<PdfBlock[]> {
  const [estimate, prefs] = await Promise.all([
    prisma.commercialDocument.findFirst({ where: { id: invoice.estimateId!, companyId }, include: { lines: { orderBy: { lineNumber: "asc" } } } }),
    salesPrefs(companyId),
  ]);
  if (!estimate) return [];
  const earlier = await prisma.arInvoiceLine.findMany({ where: { invoice: { companyId, estimateId: estimate.id, status: "POSTED", createdAt: { lt: invoice.createdAt } } } });
  const mine = await prisma.arInvoiceLine.findMany({ where: { invoiceId: invoice.id } });
  const sum = (rows: typeof mine, lineId: string) => rows.filter((r) => r.estimateLineId === lineId).reduce((t, r) => t + Number(r.estimateQuantity ?? 0), 0);
  const pct = (q: number, of: number) => `${of ? Math.round((q / of) * 1000) / 10 : 0}%`;
  const rows = estimate.lines
    .map((l) => ({ l, qty: Number(l.quantity), before: sum(earlier, l.id), now: sum(mine, l.id) }))
    .filter((r) => prefs.showCompletedLines || r.now > 0 || r.before < r.qty - 0.00005)
    .map(({ l, qty, before, now }) => [l.description, pdfMoney(l.net), pct(before, qty), pct(now, qty), pct(Math.max(qty - before - now, 0), qty)]);
  return [
    { kind: "space" },
    { kind: "text", text: `Progress on ${estimate.kind === "PROPOSAL" ? "proposal" : "estimate"} ${estimate.number}`, bold: true },
    {
      kind: "table",
      columns: [
        { header: "Line", width: 195 },
        { header: "Estimate", width: 80, align: "right" },
        { header: "Billed before", width: 80, align: "right" },
        { header: "This invoice", width: 80, align: "right" },
        { header: "Left to bill", width: 80, align: "right" },
      ],
      rows,
    },
  ];
}

const AGE_COLUMNS = [
  { key: "CURRENT", header: "Current" },
  { key: "D1_30", header: "1-30 days" },
  { key: "D31_60", header: "31-60 days" },
  { key: "D61_90", header: "61-90 days" },
  { key: "D91_120", header: "91-120 days" },
  { key: "OVER_120", header: "Over 120" },
] as const;

/**
 * What the customer owes by age at the statement date, from the same ageing as the receivables report, so it
 * adds up to the customer's share of the control account. Amounts are in the functional currency.
 */
export async function statementAgeing(companyId: string, customerId: string, asOf: string) {
  const [aged, functional] = await Promise.all([agedBalances(companyId, "receivables", asOf), functionalCurrencyOf(companyId)]);
  const mine = aged.lines.filter((l) => l.partyId === customerId);
  const buckets = AGE_COLUMNS.map((c) => ({ key: c.key, label: c.header, amount: roundMoney(mine.filter((l) => l.bucket === c.key).reduce((t, l) => t + l.outstanding, 0)) }));
  return { currency: functional, buckets, total: roundMoney(buckets.reduce((t, b) => t + b.amount, 0)) };
}

function ageingBlocks(a: Awaited<ReturnType<typeof statementAgeing>>): PdfBlock[] {
  return [
    { kind: "space" },
    { kind: "text", text: `Amount due by age (${a.currency})`, bold: true },
    {
      kind: "table",
      columns: [...a.buckets.map((b) => ({ header: b.label, width: 70, align: "right" as const })), { header: "Total", width: 85, align: "right" as const }],
      rows: [[...a.buckets.map((b) => pdfMoney(b.amount)), pdfMoney(a.total)]],
    },
  ];
}

export async function customerStatementPdf(companyId: string, customerId: string, from?: string, to?: string): Promise<PrintedDocument> {
  const [header, s, prefs] = await Promise.all([companyHeader(companyId, true), ar.customerPeriodStatement(companyId, customerId, from, to), companySettings(companyId, "sales-statements")]);
  // Shown unless the company turned it off in Sales settings.
  const ageing = prefs.ageing === false ? [] : ageingBlocks(await statementAgeing(companyId, customerId, s.to));
  const pdf = renderPdf({
    title: header.name,
    subtitle: header.subtitle,
    logo: header.logo,
    accent: header.accent,
    blocks: [...statementBlocks(s.customer, s, "Customer statement"), ...ageing],
    footer: `Statement for ${s.customer.name}`,
  });
  return { filename: `statement-${safeName(s.customer.code)}-${s.from}-${s.to}.pdf`, pdf };
}

export async function supplierStatementPdf(companyId: string, supplierId: string, from?: string, to?: string): Promise<PrintedDocument> {
  const [header, s] = await Promise.all([companyHeader(companyId), ap.supplierPeriodStatement(companyId, supplierId, from, to)]);
  const pdf = renderPdf({
    title: header.name,
    subtitle: header.subtitle,
    logo: header.logo,
    accent: header.accent,
    blocks: statementBlocks(s.supplier, s, "Supplier statement"),
    footer: `Statement for ${s.supplier.name}`,
  });
  return { filename: `supplier-statement-${safeName(s.supplier.code)}-${s.from}-${s.to}.pdf`, pdf };
}

/** Remittance advice: what a supplier payment settles, for sending to the supplier. */
export async function remittancePdf(companyId: string, paymentId: string): Promise<PrintedDocument> {
  const [header, payment] = await Promise.all([
    companyHeader(companyId),
    prisma.apPayment.findFirst({
      where: { id: paymentId, companyId },
      include: {
        supplier: true,
        allocations: { include: { bill: { select: { billNumber: true, supplierInvoiceNumber: true, billDate: true, gross: true } } } },
      },
    }),
  ]);
  if (!payment) throw new Error("Payment does not exist");
  const allocated = payment.allocations.reduce((s, a) => s + money(a.amount), 0);
  const blocks: PdfBlock[] = [
    { kind: "heading", text: `${payment.status === "REVERSED" ? "REVERSED " : ""}Remittance advice ${payment.paymentNumber}` },
    {
      kind: "pairs",
      rows: [
        ["Supplier", `${payment.supplier.name} (${payment.supplier.code})`],
        ["Payment date", pdfDate(payment.paymentDate)],
        ["Method", payment.method.replace(/_/g, " ").toLowerCase()],
        ...(payment.reference ? ([["Reference", payment.reference]] as Array<[string, string]>) : []),
        ["Amount paid", pdfMoney(payment.amount)],
        ...(money(payment.withholdingTax) ? ([["Withholding tax deducted", pdfMoney(payment.withholdingTax)]] as Array<[string, string]>) : []),
      ],
    },
    {
      kind: "table",
      columns: [
        { header: "Your invoice", width: 110 },
        { header: "Our reference", width: 100 },
        { header: "Invoice date", width: 80 },
        { header: "Invoice total", width: 90, align: "right" },
        { header: "Settled", width: 90, align: "right" },
      ],
      rows: payment.allocations.map((a) => [
        a.bill.supplierInvoiceNumber ?? "",
        a.bill.billNumber,
        pdfDate(a.bill.billDate),
        pdfMoney(a.bill.gross),
        pdfMoney(a.amount),
      ]),
      totals: ["", "", "", "Total settled", pdfMoney(allocated)],
    },
  ];
  const unallocated = money(payment.unallocated);
  if (unallocated > 0) blocks.push({ kind: "text", text: `${pdfMoney(unallocated)} is held on account against future invoices.` });
  const pdf = renderPdf({ title: header.name, subtitle: header.subtitle, logo: header.logo, accent: header.accent, blocks, footer: `Remittance ${payment.paymentNumber}` });
  return { filename: `remittance-${safeName(payment.paymentNumber)}.pdf`, pdf };
}

/** Certificate of tax withheld from one supplier payment, for the supplier to claim the credit. */
export async function whtCertificatePdf(companyId: string, paymentId: string): Promise<PrintedDocument> {
  const [header, payment, company] = await Promise.all([
    companyHeader(companyId),
    prisma.apPayment.findFirst({ where: { id: paymentId, companyId }, include: { supplier: true } }),
    prisma.company.findUnique({ where: { id: companyId }, include: { profile: true, taxSettings: true } }),
  ]);
  if (!payment) throw new Error("Payment does not exist");
  const withheld = money(payment.withholdingTax);
  if (!(withheld > 0)) throw new Error(`Payment ${payment.paymentNumber} has no withholding tax`);
  if (payment.status !== "POSTED") throw new Error(`Payment ${payment.paymentNumber} was reversed; no withholding certificate is issued`);
  const gross = money(payment.amount) + withheld;
  // Prefer the effective rate on this payment so a later change to the supplier's rate cannot rewrite history.
  const rate = gross > 0 ? Math.round((withheld / gross) * 10_000) / 100 : money(payment.supplier.whtRate);
  const payerTin = company?.taxSettings?.tin || company?.profile?.taxIdentificationNumber || "";
  const day = payment.paymentDate.toISOString().slice(0, 10);
  const monthStart = `${day.slice(0, 7)}-01`;
  const monthEnd = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const blocks: PdfBlock[] = [
    { kind: "heading", text: `Withholding tax certificate ${payment.paymentNumber}` },
    {
      kind: "pairs",
      rows: [
        ["Withholding agent (payer)", header.name],
        ["Payer TIN", payerTin || "Not recorded"],
        ["Supplier (payee)", `${payment.supplier.name} (${payment.supplier.code})`],
        ["Supplier TIN", payment.supplier.tin || "Not recorded"],
        ...(payment.supplier.whtCategory ? ([["Category", payment.supplier.whtCategory]] as Array<[string, string]>) : []),
        ["Tax period", `${pdfDate(monthStart)} to ${pdfDate(monthEnd)}`],
        ["Payment date", pdfDate(payment.paymentDate)],
        ...(payment.reference ? ([["Payment reference", payment.reference]] as Array<[string, string]>) : []),
      ],
    },
    {
      kind: "table",
      columns: [
        { header: "Gross amount", width: 130, align: "right" },
        { header: "Rate", width: 80, align: "right" },
        { header: "Tax withheld", width: 130, align: "right" },
        { header: "Net paid", width: 130, align: "right" },
      ],
      rows: [[pdfMoney(gross), `${rate}%`, pdfMoney(withheld), pdfMoney(payment.amount)]],
    },
    {
      kind: "text",
      text: `We certify that ${pdfMoney(withheld)} was withheld from the payment above and is declared and paid to the tax authority${company?.taxSettings?.taxAuthority ? ` (${company.taxSettings.taxAuthority})` : ""} by the payer.`,
    },
  ];
  const pdf = renderPdf({ title: header.name, subtitle: header.subtitle, logo: header.logo, accent: header.accent, blocks, footer: `WHT certificate ${payment.paymentNumber}` });
  return { filename: `wht-certificate-${safeName(payment.paymentNumber)}.pdf`, pdf };
}
