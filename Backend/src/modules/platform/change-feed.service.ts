import { z } from "zod";
import type { AccountingCapability } from "@exceledge/accounting-domain";
import { HttpError } from "../../lib/http";
import { prisma } from "../../lib/prisma";
import { RECORDS } from "./records";

/**
 * A long transaction commits after others that started later. Rows younger than the longest transaction are held back,
 * so a reader that has moved past a point never misses one that appears behind it.
 */
const SETTLE_MS = 65_000;

const cursorShape = z.tuple([z.string().datetime(), z.string().min(1).max(60)]);
const encode = (at: Date, id: string) => Buffer.from(JSON.stringify([at.toISOString(), id])).toString("base64url");
function decode(cursor: string) {
  try {
    const [at, id] = cursorShape.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
    return { at: new Date(at), id };
  } catch {
    throw new HttpError(400, "cursor: Use the nextCursor from the last answer");
  }
}

export const changesQuery = z.object({
  cursor: z.string().max(300).optional(),
  since: z.string().datetime({ offset: true, message: "Use a date and time such as 2026-01-31T00:00:00Z" }).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

const VERB: Record<string, string> = { CREATE: "created", POST: "posted", UPDATE: "updated", VOID: "voided", REVERSE: "reversed", DELETE: "deleted" };

/** Records created or changed after a point, oldest first, limited to the kinds this caller may see. */
export async function changesSince(companyId: string, query: z.infer<typeof changesQuery>, may: (c: AccountingCapability) => boolean, now = new Date()) {
  const kinds = Object.keys(RECORDS).filter((k) => may(RECORDS[k].needs));
  const after = query.cursor ? decode(query.cursor) : null;
  const rows = await prisma.auditEvent.findMany({
    where: {
      companyId,
      entityType: { in: kinds },
      entityId: { not: null },
      AND: [
        { createdAt: { lt: new Date(now.getTime() - SETTLE_MS) } },
        after ? { OR: [{ createdAt: { gt: after.at } }, { createdAt: after.at, id: { gt: after.id } }] } : query.since ? { createdAt: { gte: new Date(query.since) } } : {},
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: query.limit + 1,
    select: { id: true, entityType: true, entityId: true, action: true, createdAt: true },
  });
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    changes: page.map((r) => {
      const record = RECORDS[r.entityType];
      return { record: record.name, id: r.entityId, change: VERB[r.action] ?? "updated", at: r.createdAt, url: record.path && r.action !== "DELETE" ? `${record.path}${r.entityId}` : null };
    }),
    nextCursor: last ? encode(last.createdAt, last.id) : (query.cursor ?? null),
    hasMore: rows.length > query.limit,
  };
}
