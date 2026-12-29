import { roundMoney } from "@exceledge/accounting-domain";
import { Prisma } from "@prisma/client";
import { businessNow } from "./business-day";
import { money } from "./documents";
import { prisma } from "./prisma";

const SOURCES = {
  bills: Prisma.sql`ap_bills d JOIN suppliers p ON p.id = d."supplierId"`,
  invoices: Prisma.sql`ar_invoices d JOIN customers p ON p.id = d."customerId"`,
};

/**
 * What posted bills or invoices came to, what is still open and what is overdue, in the functional currency,
 * with the parties that have the most open. Added up in the database, so no list limit can cut it short.
 */
export async function documentTotals(companyId: string, source: keyof typeof SOURCES) {
  const today = businessNow().toISOString().slice(0, 10);
  const open = Prisma.sql`round((d.gross - d."amountPaid" - d."amountCredited") * d."exchangeRate", 4)`;
  const rows = await prisma.$queryRaw<Array<{ id: string; name: string; gross: Prisma.Decimal; outstanding: Prisma.Decimal; overdue: Prisma.Decimal }>>`
    SELECT p.id, p.name, sum(round(d.gross * d."exchangeRate", 4)) AS gross, sum(${open}) AS outstanding,
           coalesce(sum(${open}) FILTER (WHERE d."dueDate" < ${today}::timestamp), 0) AS overdue
    FROM ${SOURCES[source]}
    WHERE d."companyId" = ${companyId} AND d.status = 'POSTED'
    GROUP BY p.id, p.name
    ORDER BY outstanding DESC, p.name, p.id`;
  const sum = (key: "gross" | "outstanding" | "overdue") => roundMoney(rows.reduce((s, r) => s + money(r[key]), 0));
  return {
    gross: sum("gross"),
    outstanding: sum("outstanding"),
    overdue: sum("overdue"),
    top: rows.map((r) => ({ id: r.id, name: r.name, outstanding: money(r.outstanding) })).filter((r) => r.outstanding > 0).slice(0, 3),
  };
}
