import { Router } from "express";
import { actorOf, handle } from "../../lib/http";
import { authenticateErpJwt, requireCapability, resolveCompany } from "../../middleware/auth";
import * as billing from "./time-billing.service";

/** Billable time waiting for an invoice, and the hourly rates customers are charged. */
export const timeBillingRouter = Router();
timeBillingRouter.use(authenticateErpJwt, resolveCompany);

timeBillingRouter.get("/customers/:id/unbilled", requireCapability("ar:view"), handle((req) => billing.unbilledTime(req.companyId!, req.params.id)));
timeBillingRouter.get("/rates", requireCapability("ar:view"), handle((req) => billing.listRates(req.companyId!, typeof req.query.customerId === "string" ? req.query.customerId : undefined)));
timeBillingRouter.put("/rates", requireCapability("ar:manage"), handle((req) => billing.saveRate(req.companyId!, billing.rateBody.parse(req.body), actorOf(req))));
timeBillingRouter.delete("/rates/:id", requireCapability("ar:manage"), handle((req) => billing.deleteRate(req.companyId!, req.params.id, actorOf(req))));
