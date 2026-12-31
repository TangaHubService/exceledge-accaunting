import { roundMoney } from "@exceledge/accounting-domain";
import { money } from "../../lib/documents";
import { prisma } from "../../lib/prisma";

export type TaxableRow = { side: "SALE" | "PURCHASE"; label: string; rate: number | null; taxable: number; vat: number };

type Num = { toString(): string } | number | null | undefined;

/**
 * The value of sales and purchases behind the VAT in a period, by rate, in the functional currency, taken from
 * the posted documents. VAT in the ledger that no document explains (journals, adjustments, voids of earlier
 * periods) is shown on its own row, so the VAT column always adds up to the ledger.
 */
export async function vatTaxableSchedule(companyId: string, start: Date, end: Date, ledger: { output: number; input: number }): Promise<TaxableRow[]> {
  const period = { gte: start, lte: end };
  const posted = { companyId, status: "POSTED" as const };
  const [codes, invoices, debits, credits, bills, supplierCredits, expenses] = await Promise.all([
    prisma.taxCode.findMany({ where: { companyId } }),
    prisma.arInvoice.findMany({ where: { ...posted, invoiceDate: period }, include: { lines: true } }),
    prisma.arDebitNote.findMany({ where: { ...posted, noteDate: period } }),
    prisma.arCreditNote.findMany({ where: { ...posted, noteDate: period } }),
    prisma.apBill.findMany({ where: { ...posted, billDate: period }, include: { lines: true } }),
    prisma.apCreditNote.findMany({ where: { ...posted, noteDate: period } }),
    prisma.expense.findMany({ where: { ...posted, expenseDate: period } }),
  ]);
  const byCode = new Map(codes.map((c) => [c.code, c]));
  const standard = [...new Set(codes.filter((c) => Number(c.ratePercent) > 0).map((c) => Number(c.ratePercent)))];
  const rows = new Map<string, TaxableRow>();

  function add(side: TaxableRow["side"], label: string, rate: number | null, taxable: number, vat: number) {
    const key = `${side}|${label}`;
    const row = rows.get(key) ?? { side, label, rate, taxable: 0, vat: 0 };
    row.taxable = roundMoney(row.taxable + taxable);
    row.vat = roundMoney(row.vat + vat);
    rows.set(key, row);
  }
  /** A line says what it is through its tax code. */
  function addLine(side: TaxableRow["side"], code: string | null, rate: Num, net: Num, tax: Num, fx: number) {
    const found = code ? byCode.get(code) : undefined;
    const pct = money(rate ?? 0);
    const value = roundMoney(money(net ?? 0) * fx);
    const vat = roundMoney(money(tax ?? 0) * fx);
    if (found?.taxType === "EXCISE") return;
    if (pct > 0) add(side, `Standard rated ${pct}%`, pct, value, vat);
    else if (found?.taxType === "ZERO_RATED") add(side, "Zero rated", 0, value, vat);
    else if (found?.taxType === "EXEMPT") add(side, "Exempt", null, value, vat);
    else add(side, "No tax code", null, value, vat);
  }
  /** A document with only totals: the rate is worked out from them. */
  function addTotals(side: TaxableRow["side"], net: Num, tax: Num, fx: number, sign = 1) {
    const value = roundMoney(money(net ?? 0) * fx * sign);
    const vat = roundMoney(money(tax ?? 0) * fx * sign);
    if (!vat) return add(side, "No tax code", null, value, 0);
    const rate = standard.find((r) => value && Math.abs((vat / value) * 100 - r) < 0.1);
    add(side, rate ? `Standard rated ${rate}%` : "VAT charged, rate not recorded", rate ?? null, value, vat);
  }

  for (const d of invoices) {
    const fx = money(d.exchangeRate);
    if (d.lines.length) for (const l of d.lines) addLine("SALE", l.taxCode, l.taxRate, l.net, l.tax, fx);
    else addTotals("SALE", money(d.net) - money(d.discount), d.tax, fx);
  }
  for (const d of debits) addTotals("SALE", d.net, d.tax, money(d.exchangeRate));
  for (const d of credits) addTotals("SALE", d.net, d.tax, money(d.exchangeRate), -1);
  for (const d of bills) {
    const fx = money(d.exchangeRate);
    if (d.lines.length) for (const l of d.lines) addLine("PURCHASE", l.taxCode, l.taxRate, l.net, l.tax, fx);
    else addTotals("PURCHASE", money(d.net) - money(d.discount), d.tax, fx);
  }
  for (const d of supplierCredits) addTotals("PURCHASE", d.net, d.tax, money(d.exchangeRate), -1);
  for (const d of expenses) addTotals("PURCHASE", d.netAmount, d.taxAmount, 1);

  for (const [side, total] of [["SALE", ledger.output], ["PURCHASE", ledger.input]] as const) {
    const explained = roundMoney([...rows.values()].filter((r) => r.side === side).reduce((s, r) => s + r.vat, 0));
    const other = roundMoney(total - explained);
    if (other) rows.set(`${side}|other`, { side, label: "Other VAT entries (value not recorded)", rate: null, taxable: 0, vat: other });
  }
  return [...rows.values()]
    .filter((r) => r.taxable || r.vat)
    .sort((a, b) => a.side.localeCompare(b.side) * -1 || (b.rate ?? -1) - (a.rate ?? -1) || a.label.localeCompare(b.label));
}
