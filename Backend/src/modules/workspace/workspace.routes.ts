import { Router } from "express";
import { z } from "zod";
import { actorOf, handle, HttpError, isoDay, sendError } from "../../lib/http";
import { type AuthedRequest, authenticateErpJwt, can, requireCapability, resolveCompany } from "../../middleware/auth";
import { backupStatus } from "../platform/backup.service";
import { nextNumbers } from "../commercial/commercial.service";
import { exportFormat, sendReport } from "../../lib/report-export";
import { parsePage } from "../../lib/pagination";
import * as fields from "./custom-fields.service";
import * as lists from "./lists.service";
import * as projects from "./projects.service";
import * as team from "./team.service";
import { listTransactions } from "./transactions.service";
import * as rules from "./workflow-rules.service";
import * as workspace from "./workspace.service";

const userOf = (req: AuthedRequest): workspace.WorkspaceUser => ({ userId: req.erpUser!.userId, can: (c) => can(req, c) });
const str = (q: unknown) => (typeof q === "string" && q.trim() ? q.trim() : undefined);

/* ── Projects ─────────────────────────────────────────────────────────────────── */

export const projectsRouter = Router();
projectsRouter.use(authenticateErpJwt, requireCapability("project:view"), resolveCompany);
const manageProjects = requireCapability("project:manage");

projectsRouter.get("/", handle((req) => projects.listProjects(req.companyId!)));
projectsRouter.get("/figures", handle((req) => projects.allProjectFigures(req.companyId!, can(req, "team:manage"))));
projectsRouter.get("/:id", handle((req) => projects.getProject(req.companyId!, req.params.id)));
projectsRouter.get("/:id/financials", handle((req) => projects.projectFinancials(req.companyId!, req.params.id, can(req, "team:manage"))));
projectsRouter.put("/:id", manageProjects, handle((req) => projects.saveProject(req.companyId!, req.params.id, projects.projectBody.parse(req.body), actorOf(req))));
projectsRouter.delete("/:id", manageProjects, handle((req) => projects.deleteProject(req.companyId!, req.params.id, actorOf(req))));
projectsRouter.post("/:id/links", manageProjects, handle((req) => projects.linkTransactions(req.companyId!, req.params.id, projects.linkBody.parse(req.body).links, actorOf(req))));
projectsRouter.delete("/:id/links/:kind/:sourceId", manageProjects, handle((req) => projects.unlinkTransaction(req.companyId!, req.params.id, req.params.kind, req.params.sourceId, actorOf(req))));

/* ── Tasks ────────────────────────────────────────────────────────────────────── */

export const tasksRouter = Router();
tasksRouter.use(authenticateErpJwt, requireCapability("project:view"), resolveCompany);
tasksRouter.get("/", handle((req) => projects.listTasks(req.companyId!)));
tasksRouter.put("/:id", manageProjects, handle((req) => projects.saveTask(req.companyId!, req.params.id, projects.taskBody.parse(req.body), actorOf(req))));
tasksRouter.delete("/:id", manageProjects, handle((req) => projects.deleteTask(req.companyId!, req.params.id, actorOf(req))));

/* ── Team ─────────────────────────────────────────────────────────────────────── */

export const teamRouter = Router();
teamRouter.use(authenticateErpJwt, requireCapability("team:view"), resolveCompany);
const manageTeam = requireCapability("team:manage");
const canSeePrivate = (req: AuthedRequest) => can(req, "team:manage");

teamRouter.get("/employees", handle((req) => team.listEmployees(req.companyId!, canSeePrivate(req))));
teamRouter.get("/employees/:id", handle((req) => team.getEmployee(req.companyId!, req.params.id, canSeePrivate(req))));
teamRouter.put("/employees/:id", manageTeam, handle((req) => team.saveEmployee(req.companyId!, req.params.id, team.employeeBody.parse(req.body), actorOf(req))));
teamRouter.put("/employees/:id/cost", manageTeam, handle((req) => team.setEmployeeCost(req.companyId!, req.params.id, team.employeeCostBody.parse(req.body), actorOf(req))));
teamRouter.delete("/employees/:id", manageTeam, handle((req) => team.deleteEmployee(req.companyId!, req.params.id, actorOf(req))));

teamRouter.get(
  "/time",
  handle((req) => {
    const q = z.object({ from: isoDay.optional(), to: isoDay.optional() }).parse({ from: str(req.query.from), to: str(req.query.to) });
    const status = z.enum(["unbilled", "billed", "nonbillable"]).optional().parse(str(req.query.status));
    return team.listTime(req.companyId!, { ...q, status, employeeId: str(req.query.employeeId), supplierId: str(req.query.supplierId), customerId: str(req.query.customerId), projectId: str(req.query.projectId) });
  }),
);
teamRouter.get("/time/:id", handle((req) => team.getTime(req.companyId!, req.params.id)));
teamRouter.post("/time", handle((req) => team.createTime(req.companyId!, team.timeBody.parse(req.body), actorOf(req)), 201));
teamRouter.post("/time/weekly", handle((req) => team.createWeekly(req.companyId!, team.weeklyBody.parse(req.body), actorOf(req)), 201));
// The person who entered the time, or a team manager, may change or delete it until it is billed.
teamRouter.put("/time/:id", handle((req) => team.updateTime(req.companyId!, req.params.id, team.timeBody.parse(req.body), actorOf(req))));
teamRouter.delete("/time/:id", handle((req) => team.deleteTime(req.companyId!, req.params.id, actorOf(req))));

/* ── Workspace: the whole-company transaction list and saved screen state ─────── */

export const workspaceRouter = Router();
workspaceRouter.use(authenticateErpJwt, resolveCompany);

/** Everything the screens load on sign-in; each part appears only for roles allowed to see it. */
workspaceRouter.get(
  "/bootstrap",
  handle(async (req) => {
    const [collections, numbers] = await Promise.all([workspace.bootstrap(req.companyId!, userOf(req)), nextNumbers(req.companyId!)]);
    return {
      collections,
      nextNumbers: numbers,
      projects: can(req, "project:view") ? await projects.listProjects(req.companyId!) : [],
      tasks: can(req, "project:view") ? await projects.listTasks(req.companyId!) : [],
      transactions: can(req, "report:view") ? (await listTransactions(req.companyId!, { pageSize: 2000 })).rows : [],
    };
  }),
);

workspaceRouter.get(
  "/transactions",
  requireCapability("report:view"),
  handle((req) => {
    const q = z
      .object({ from: isoDay.optional(), to: isoDay.optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(2000).optional() })
      .parse({ from: str(req.query.from), to: str(req.query.to), page: str(req.query.page), pageSize: str(req.query.pageSize) });
    return listTransactions(req.companyId!, { ...q, kind: str(req.query.kind), projectId: str(req.query.projectId), q: str(req.query.q) });
  }),
);

/* ── Lists behind the menu, search, menu counts and the company switcher ──────── */

workspaceRouter.get("/lists/:list", async (req: AuthedRequest, res) => {
  try {
    const needs = lists.listDef(req.params.list).needs;
    if (!can(req, needs)) throw new HttpError(403, `Missing capability: ${needs}`);
    const query = lists.listQuery.parse(Object.fromEntries(Object.keys(lists.listQuery.shape).map((k) => [k, str(req.query[k])])));
    const format = exportFormat(req.query.format);
    if (format) return await sendReport(res, await lists.exportList(req.companyId!, req.params.list, query), format);
    res.json({ success: true, data: await lists.readList(req.companyId!, req.params.list, query, parsePage(req.query)) });
  } catch (e) {
    sendError(res, e);
  }
});
workspaceRouter.get("/search", handle((req) => lists.search(req.companyId!, (str(req.query.q) ?? "").slice(0, 200), (c) => can(req, c))));
workspaceRouter.get("/getting-started", handle((req) => lists.gettingStarted(req.companyId!)));
workspaceRouter.get("/menu-counts", handle((req) => lists.menuCounts(req.companyId!, (c) => can(req, c))));
workspaceRouter.get(
  "/companies",
  handle((req) => {
    const user = req.erpUser;
    const ids = [...(user?.organizationIds ?? []), ...(Array.isArray(user?.organizationId) ? user.organizationId : [user?.organizationId]), user?.activeOrganizationId];
    return lists.myCompanies(req.companyId!, [...new Set(ids.filter((id): id is number => typeof id === "number"))]);
  }),
);

const recordId = z.string().regex(/^[A-Za-z0-9_.-]{1,120}$/, "Invalid record id");

workspaceRouter.get("/records/:collection", handle((req) => workspace.listRecords(req.companyId!, req.params.collection, userOf(req))));
workspaceRouter.put("/records/:collection/:id", handle((req) => workspace.saveRecord(req.companyId!, req.params.collection, recordId.parse(req.params.id), req.body, userOf(req))));
workspaceRouter.delete("/records/:collection/:id", handle((req) => workspace.deleteRecord(req.companyId!, req.params.collection, recordId.parse(req.params.id), userOf(req))));

/* ── Custom fields ────────────────────────────────────────────────────────────── */

const fieldActor = (req: AuthedRequest) => ({ ...actorOf(req), capabilities: req.capabilities ? [...req.capabilities] : undefined });
workspaceRouter.get("/custom-fields", handle((req) => fields.listFields(req.companyId!)));
workspaceRouter.post("/custom-fields", requireCapability("setup:prepare"), handle((req) => fields.saveField(req.companyId!, null, fields.fieldBody.parse(req.body), fieldActor(req)), 201));
workspaceRouter.put("/custom-fields/:id", requireCapability("setup:prepare"), handle((req) => fields.saveField(req.companyId!, req.params.id, fields.fieldBody.parse(req.body), fieldActor(req))));
workspaceRouter.get("/custom-values/:entityType/:entityId", handle((req) => fields.recordValues(req.companyId!, req.params.entityType, req.params.entityId, fieldActor(req))));
workspaceRouter.put("/custom-values/:entityType/:entityId", handle((req) => fields.saveValues(req.companyId!, req.params.entityType, req.params.entityId, z.record(z.string(), z.string().max(500)).parse(req.body), fieldActor(req))));

/* ── Workflow rules ───────────────────────────────────────────────────────────── */

const managePlatform = requireCapability("platform:manage");
workspaceRouter.get("/rules", managePlatform, handle((req) => rules.listRules(req.companyId!)));
workspaceRouter.post("/rules", managePlatform, handle((req) => rules.saveRule(req.companyId!, null, rules.ruleBody.parse(req.body), actorOf(req)), 201));
workspaceRouter.put("/rules/:id", managePlatform, handle((req) => rules.saveRule(req.companyId!, req.params.id, rules.ruleBody.parse(req.body), actorOf(req))));
workspaceRouter.delete("/rules/:id", managePlatform, handle((req) => rules.deleteRule(req.companyId!, req.params.id, actorOf(req))));

/* ── Backups: the server's, so only for people who manage the platform ────────── */

workspaceRouter.get("/backups", managePlatform, handle(() => backupStatus()));
