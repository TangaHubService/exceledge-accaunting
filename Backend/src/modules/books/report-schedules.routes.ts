import { Router } from "express";
import { actorOf, handle } from "../../lib/http";
import { inTransaction } from "../../lib/prisma";
import { type AuthedRequest, authenticateErpJwt, can, requireCapability, resolveCompany } from "../../middleware/auth";
import * as schedules from "./report-schedules.service";

export const reportSchedulesRouter = Router();
reportSchedulesRouter.use(authenticateErpJwt, requireCapability("report:view"), resolveCompany);

const canOf = (req: AuthedRequest) => (c: Parameters<typeof can>[1]) => can(req, c);
// Sends company figures outside the app, so seeing reports is not enough.
const manage = requireCapability("close:manage");

reportSchedulesRouter.get("/", handle((req) => schedules.listSchedules(req.companyId!, canOf(req))));
reportSchedulesRouter.get("/options", handle(async (req) => schedules.scheduleOptions(canOf(req))));
reportSchedulesRouter.post("/", manage, handle((req) => inTransaction(() => schedules.createSchedule(req.companyId!, schedules.scheduleBody.parse(req.body), actorOf(req), canOf(req))), 201));
reportSchedulesRouter.put("/:id", manage, handle((req) => inTransaction(() => schedules.updateSchedule(req.companyId!, req.params.id, schedules.scheduleBody.parse(req.body), actorOf(req), canOf(req)))));
reportSchedulesRouter.delete("/:id", manage, handle((req) => inTransaction(() => schedules.deleteSchedule(req.companyId!, req.params.id, actorOf(req), canOf(req)))));
reportSchedulesRouter.post("/:id/send", manage, handle((req) => inTransaction(() => schedules.sendNow(req.companyId!, req.params.id, actorOf(req), canOf(req))), 201));
