import { z } from "zod";
import { roundMoney } from "@exceledge/accounting-domain";
import { prisma } from "../../lib/prisma";
import { isoDay } from "../../lib/http";
import { agedBalances } from "../books/ageing.service";
import { getTrialBalance } from "../books/books.service";
import { readNumber } from "./imports.service";
import { lookups } from "./lookups";

export const compareBody = z.object({
  kind: z.enum(["trial-balance", "customers", "suppliers"]),
  asOf: isoDay,
  rows: z.array(z.object({ name: z.string().max(400).default(""), debit: z.string().max(60).default(""), credit: z.string().max(60).default(""), balance: z.string().max(60).default("") })).min(1, "The file has no rows").max(5000),
});

export type CompareRow = { name: string; theirs: number; ours: number; difference: number; open: string | null };

/** Rows a report adds for its own totals are not records. */
const TOTAL = /^(grand )?total\b/i;

/**
 * Sets another system's report beside this one's on the same date, one account, customer or supplier at a time.
 * Debits are positive for accounts; money owed is positive for customers and suppliers. Changes nothing.
 */
export async function compareReport(companyId: string, input: z.infer<typeof compareBody>) {
  const find = lookups(companyId);
  const problems: Array<{ row: number; name: string; error: string }> = [];
  const rows = new Map<string, CompareRow>();
  const amount = (v: string) => (v.trim() ? readNumber(v) : 0);
  const asOf = new Date(`${input.asOf.slice(0, 10)}T23:59:59.999Z`);

  if (input.kind === "trial-balance") {
    for (const r of (await getTrialBalance(companyId, { asOf })).rows as Array<{ accountId: string; code: string; name: string; debit: number; credit: number }>) {
      const ours = roundMoney(r.debit - r.credit);
      if (ours) rows.set(r.accountId, { name: `${r.code} ${r.name}`, theirs: 0, ours, difference: 0, open: `/ledger?account=${r.accountId}` });
    }
  } else {
    const side = input.kind === "customers" ? "receivables" : "payables";
    for (const l of (await agedBalances(companyId, side, asOf)).lines) {
      const row = rows.get(l.partyId) ?? { name: l.partyName, theirs: 0, ours: 0, difference: 0, open: l.partyCode ? `/${input.kind}/${l.partyId}` : null };
      row.ours = roundMoney(row.ours + l.outstanding);
      rows.set(l.partyId, row);
    }
  }

  for (const [i, r] of input.rows.entries()) {
    const name = r.name.trim();
    if (!name || TOTAL.test(name)) continue;
    try {
      const theirs = roundMoney(r.balance.trim() ? amount(r.balance) : amount(r.debit) - amount(r.credit));
      const found = input.kind === "trial-balance" ? await find.account(name) : input.kind === "customers" ? await find.customer(name) : await find.supplier(name);
      const row = rows.get(found.id) ?? { name, theirs: 0, ours: 0, difference: 0, open: input.kind === "trial-balance" ? `/ledger?account=${found.id}` : `/${input.kind}/${found.id}` };
      row.theirs = roundMoney(row.theirs + theirs);
      rows.set(found.id, row);
    } catch (e) {
      problems.push({ row: i + 1, name, error: (e as Error).message });
    }
  }
  const list = [...rows.values()].map((r) => ({ ...r, difference: roundMoney(r.ours - r.theirs) })).filter((r) => r.theirs || r.ours);
  list.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.name.localeCompare(b.name));
  const different = list.filter((r) => r.difference).length;
  const sum = (key: "theirs" | "ours") => roundMoney(list.reduce((t, r) => t + r[key], 0));
  return { asOf: input.asOf.slice(0, 10), rows: list, problems, different, matches: !different && !problems.length && list.length > 0, totals: { theirs: sum("theirs"), ours: sum("ours") } };
}

/** What this company already has, so the move from another system shows how far it has got. */
export async function progress(companyId: string) {
  const [years, accounts, customers, suppliers, items, invoices, bills, opening] = await Promise.all([
    prisma.financialYear.count({ where: { companyId } }),
    prisma.account.count({ where: { companyId } }),
    prisma.customer.count({ where: { companyId } }),
    prisma.supplier.count({ where: { companyId } }),
    prisma.inventoryItem.count({ where: { companyId } }),
    prisma.arInvoice.count({ where: { companyId, sourceDocumentType: "CustomerOpening" } }),
    prisma.apBill.count({ where: { companyId, sourceDocumentType: "SupplierOpening" } }),
    prisma.journal.count({ where: { companyId, journalType: "OPENING_BALANCE", status: "POSTED" } }),
  ]);
  return { years, accounts, customers, suppliers, items, invoices, bills, opening };
}
