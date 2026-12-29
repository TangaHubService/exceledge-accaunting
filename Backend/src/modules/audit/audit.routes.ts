import { Router } from "express";
import type { Prisma } from "@prisma/client";
import {
  AuthedRequest,
  authenticateErpJwt,
  requireCapability,
  resolveCompany,
} from "../../middleware/auth";
import { prisma } from "../../lib/prisma";
import { handle, HttpError, sendError } from "../../lib/http";
import { pageArgs, pageResult, parsePage } from "../../lib/pagination";
import { csvCell } from "../../lib/report-export";

export const auditRouter = Router();

auditRouter.use(authenticateErpJwt, requireCapability("audit:view"), resolveCompany);

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

function filters(req: AuthedRequest): Prisma.AuditEventWhereInput {
  const where: Prisma.AuditEventWhereInput = { companyId: req.companyId };
  const userId = Number(text(req.query.userId));
  // 0 is the app itself: schedules and other work nobody was signed in for.
  if (text(req.query.userId) && Number.isInteger(userId) && userId >= 0) where.erpUserId = userId;
  if (text(req.query.entityType)) where.entityType = text(req.query.entityType);
  if (text(req.query.entityId)) where.entityId = text(req.query.entityId);
  if (text(req.query.action)) where.action = text(req.query.action)!.toUpperCase();
  const from = text(req.query.from);
  const to = text(req.query.to);
  // A plain day is a UTC day; a full timestamp is used as it is, so a screen can ask for days in its own time zone.
  const at = (value: string, end: string) => {
    const d = new Date(value.length > 10 ? value : `${value}T${end}`);
    if (Number.isNaN(d.getTime())) throw new HttpError(400, "Enter a valid date");
    return d;
  };
  if (from || to) where.createdAt = { ...(from ? { gte: at(from, "00:00:00.000Z") } : {}), ...(to ? { lte: at(to, "23:59:59.999Z") } : {}) };
  return where;
}

/** One page of the trail, with what can be filtered on: only people and kinds of record that are really in it. */
auditRouter.get("/page", handle(async (req) => {
  const where = filters(req);
  const p = parsePage(req.query, { defaultSize: 25, maxSize: 100 });
  const [rows, total, users, kinds] = await Promise.all([
    prisma.auditEvent.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], ...pageArgs(p) }),
    prisma.auditEvent.count({ where }),
    prisma.auditEvent.findMany({ where: { companyId: req.companyId }, distinct: ["erpUserId"], select: { erpUserId: true }, orderBy: { erpUserId: "asc" }, take: 500 }),
    prisma.auditEvent.findMany({ where: { companyId: req.companyId }, distinct: ["entityType"], select: { entityType: true }, orderBy: { entityType: "asc" }, take: 500 }),
  ]);
  return { ...pageResult(rows, total, p), users: users.map((u) => u.erpUserId), entityTypes: kinds.map((e) => e.entityType) };
}));

auditRouter.get("/", handle(async (req) => {
  const take = Math.min(Math.max(Number(req.query.limit ?? 50) || 50, 1), 500);
  return prisma.auditEvent.findMany({ where: filters(req), orderBy: { createdAt: "desc" }, take });
}));

auditRouter.get("/export.csv", async (req: AuthedRequest, res) => {
  let where: Prisma.AuditEventWhereInput;
  try {
    where = filters(req);
  } catch (e) {
    return sendError(res, e);
  }
  const rows = await prisma.auditEvent.findMany({ where, orderBy: { createdAt: "desc" }, take: 50_000 });
  const header = ["createdAt", "erpUserId", "erpRole", "action", "entityType", "entityId", "sectionKey", "ipAddress", "beforeJson", "afterJson"] as const;
  const lines = [header.join(",")];
  for (const row of rows) lines.push(header.map((k) => csvCell(row[k])).join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(lines.join("\n"));
});
