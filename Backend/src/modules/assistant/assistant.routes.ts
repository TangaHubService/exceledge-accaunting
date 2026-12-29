import { Router } from "express";
import { handle } from "../../lib/http";
import { authenticateErpJwt, can, requireCapability, resolveCompany } from "../../middleware/auth";
import * as assistant from "./assistant.service";

/** People only: an API key can't spend the company's AI allowance. */
export const assistantRouter = Router();
assistantRouter.use(authenticateErpJwt, resolveCompany);

assistantRouter.get("/status", handle((req) => assistant.assistantStatus(req.companyId!)));
assistantRouter.post("/ask", requireCapability("report:view"), handle((req) => assistant.ask(req.companyId!, req.erpUser!.userId, assistant.askBody.parse(req.body), (c) => can(req, c))));
