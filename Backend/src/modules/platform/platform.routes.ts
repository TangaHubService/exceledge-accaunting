import { Router } from "express";
import { z } from "zod";
import { actorOf, handle } from "../../lib/http";
import { authenticate, can, requireCapability, resolveCompany } from "../../middleware/auth";
import { changesQuery, changesSince } from "./change-feed.service";
import * as practice from "./practice.service";

export const platformRouter = Router();
platformRouter.use(authenticate, resolveCompany);

// Any signed-in reader or key may ask; what comes back is limited to the records each may see.
platformRouter.get("/changes", handle((req) => changesSince(req.companyId!, changesQuery.parse(req.query), (c) => can(req, c))));

platformRouter.get("/practice", requireCapability("setup:view"), handle((req) => practice.practiceStatus(req.companyId!)));
platformRouter.post("/practice", requireCapability("setup:prepare"), handle((req) => practice.openPractice(req.companyId!, z.object({ restart: z.boolean().default(false) }).parse(req.body ?? {}), { ...actorOf(req), erpUserId: req.erpUser!.userId })));
