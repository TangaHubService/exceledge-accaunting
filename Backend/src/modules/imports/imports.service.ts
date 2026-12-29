import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { Actor } from "../../lib/http";
import { inTransaction, lockForTransaction, prisma } from "../../lib/prisma";
import { workbookRows } from "../../lib/workbook";
import { writeAudit } from "../audit/audit.service";
import { type Column, type ImportType, importType, type Row } from "./import-types";
import { lookups } from "./lookups";

export const MAX_ROWS = 2000;
const DATE_FORMATS = ["YMD", "DMY", "MDY"] as const;
type DateFormat = (typeof DATE_FORMATS)[number];

export const importBody = z.object({
  dryRun: z.boolean().default(false),
  /** Record documents imported before once more, for example after voiding them. */
  again: z.boolean().default(false),
  dateFormat: z.enum(DATE_FORMATS).default("YMD"),
  rows: z.array(z.record(z.string().max(40), z.string().max(4000))).min(1, "The file has no rows").max(MAX_ROWS, `At most ${MAX_ROWS.toLocaleString("en-US")} rows at a time`),
});

/** A date as the file writes it, in the order the person said it uses. A real date only: 31/02 is refused. */
export function readDate(value: string, format: DateFormat) {
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  const parts = iso ? [iso[1], iso[2], iso[3]] : value.match(/^(\d{1,4})[/.\- ](\d{1,2})[/.\- ](\d{1,4})$/)?.slice(1);
  if (!parts) throw new Error(`${value} isn't a date`);
  const [a, b, c] = parts.map(Number);
  let [y, m, d] = iso || format === "YMD" ? [a, b, c] : format === "DMY" ? [c, b, a] : [c, a, b];
  if (y < 100) y += 2000;
  const real = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || y > 2200 || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) throw new Error(`${value} isn't a real date in the order you chose`);
  return real.toISOString().slice(0, 10);
}

/** 1,250,000.50 or (500) or -500. A value that isn't a number is refused, never read as zero. */
export function readNumber(value: string) {
  const text = value.replace(/^'(?=[=+\-@])/, "").trim();
  const negative = /^\(.*\)$/.test(text) || /^-/.test(text) || /-$/.test(text);
  const digits = text.replace(/^\(|\)$/g, "").replace(/^-|-$/g, "").replace(/^(rwf|frw|usd|eur|\$|€)\s*/i, "").replace(/[\s\u00a0]/g, "");
  // Commas only between thousands: "1,5" may mean one and a half, so it isn't guessed.
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(digits)) throw new Error(`${value} isn't a number; write it like 1250000.50`);
  const n = Number(digits.replace(/,/g, ""));
  return negative ? -n : n;
}

function readRow(type: ImportType, raw: Record<string, string>, format: DateFormat): Row {
  const out: Row = {};
  for (const c of type.columns) {
    const text = (raw[c.key] ?? "").trim().replace(/^'(?=[=+\-@])/, "");
    if (!text) {
      if (c.required) throw new Error(`${c.label} is required`);
      continue;
    }
    out[c.key] = c.kind === "date" ? readDate(text, format) : c.kind === "number" ? readNumber(text) : c.kind === "yesno" ? /^(y|yes|true|1|x|oui|yego)$/i.test(text) : text;
  }
  return out;
}

const digest = (row: Row) => createHash("sha256").update(JSON.stringify(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)))).digest("hex").slice(0, 32);

class DryRun extends Error {}
function reason(e: unknown) {
  if (e instanceof z.ZodError) return e.issues[0].message;
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return "That number or code is already in use";
  // Database and programming faults are ours: log them and don't leak their text.
  if (e instanceof TypeError || (e as Error).name?.startsWith("PrismaClient")) {
    console.error(e);
    return "This row couldn't be saved because of a problem on our side";
  }
  return (e as Error).message;
}

export type RowResult = { row: number; name: string; ok: boolean; error?: string };

/**
 * Records each document of the file by itself, so one bad row doesn't stop the rest. A check run does everything for
 * real and undoes it, so "ready" means it will save. Each document is remembered, so the same file can't go in twice.
 */
export async function runImport(companyId: string, typeId: string, input: z.infer<typeof importBody>, actor: Actor) {
  const type = importType(typeId)!;
  const find = lookups(companyId);
  const results: RowResult[] = [];
  const documents = new Map<string, Array<{ row: number; data: Row }>>();
  const broken = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const [i, raw] of input.rows.entries()) {
    const row = i + 2;
    const rawNumber = (raw.number ?? "").trim();
    try {
      const data = readRow(type, raw, input.dateFormat);
      let key = rawNumber ? `n:${rawNumber.toLowerCase()}` : `h:${digest(data)}`;
      if (!type.grouped) {
        // The same line twice in one file is two records; the same file twice is a mistake.
        const times = (seen.get(key) ?? 0) + 1;
        seen.set(key, times);
        if (rawNumber && times > 1) throw new Error(`${rawNumber} appears twice in the file`);
        if (!rawNumber && times > 1) key = `${key}:${times}`;
      }
      (documents.get(key) ?? documents.set(key, []).get(key)!).push({ row, data });
    } catch (e) {
      results.push({ row, name: label(raw), ok: false, error: reason(e) });
      // One unreadable line would leave the document short, so none of it is saved.
      if (type.grouped && rawNumber) broken.set(`n:${rawNumber.toLowerCase()}`, `Row ${row} of ${rawNumber} has a problem, so all of it is left out`);
    }
  }

  let documentsSaved = 0;
  for (const [key, rows] of documents) {
    const name = label(input.rows[rows[0].row - 2]);
    let error = broken.get(key);
    if (!error) {
      try {
        await inTransaction(async () => {
          await lockForTransaction(`import:${companyId}:${typeId}:${key}`);
          const before = await prisma.importedRecord.findUnique({ where: { companyId_type_sourceKey: { companyId, type: typeId, sourceKey: key } } });
          if (before && !input.again) throw new Error(`Already imported on ${before.createdAt.toISOString().slice(0, 10)}${before.entityNumber ? ` as ${before.entityNumber}` : ""}`);
          const made = await type.create({ companyId, find, actor }, rows.map((r) => r.data));
          const record = { entityId: made.id, entityNumber: made.number ?? null, createdByErpUserId: actor.erpUserId, createdAt: new Date() };
          await prisma.importedRecord.upsert({ where: { companyId_type_sourceKey: { companyId, type: typeId, sourceKey: key } }, create: { companyId, type: typeId, sourceKey: key, ...record }, update: record });
          if (input.dryRun) throw new DryRun();
        });
      } catch (e) {
        if (!(e instanceof DryRun)) error = reason(e);
      }
    }
    if (!error) documentsSaved += 1;
    for (const r of rows) results.push({ row: r.row, name, ok: !error, ...(error ? { error } : {}) });
  }
  results.sort((a, b) => a.row - b.row);
  const failed = results.filter((r) => !r.ok).length;
  if (!input.dryRun && documentsSaved) await writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "IMPORT", entityType: type.title, afterJson: { type: typeId, documents: documentsSaved, rows: results.length - failed }, ...actor.meta });
  // `succeeded` counts documents: three lines of one receipt are one receipt.
  return { dryRun: input.dryRun, total: input.rows.length, documents: documentsSaved, succeeded: documentsSaved, failed, results };
}

const label = (raw: Record<string, string>) => [raw.number, raw.customer ?? raw.supplier ?? raw.party ?? raw.person ?? raw.name ?? raw.firstName].filter(Boolean).join(" · ");

/* ── Reading a file ─────────────────────────────────────────────────────────── */

export const readBody = z.object({ data: z.string().min(1).max(7_500_000, "The file is larger than 5 MB") });

/** Rows of an uploaded Excel file, as text. CSV is read in the browser. */
export const readWorkbook = (body: z.infer<typeof readBody>) => workbookRows(Buffer.from(body.data, "base64"), true);

export const typeInfo = (id: string, type: ImportType) => ({
  id,
  title: type.title,
  noun: type.noun,
  plural: type.plural,
  hint: type.hint,
  listPath: type.listPath,
  grouped: Boolean(type.grouped),
  columns: type.columns.map(({ key, label: name, required, kind, aliases, example }: Column) => ({ key, label: name, required: Boolean(required), kind: kind ?? "text", aliases, example: example ?? "" })),
});
