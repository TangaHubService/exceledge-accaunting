import { type Request, Router } from "express";
import { z } from "zod";
import { env } from "../../config/env";
import { actorOf, handle } from "../../lib/http";
import { parsePage } from "../../lib/pagination";
import { authenticate, requireCapability, resolveCompany } from "../../middleware/auth";
import { rateLimit } from "../../middleware/rate-limit";
import * as payments from "./online-payments.service";

export const onlinePaymentsRouter = Router();
onlinePaymentsRouter.use(authenticate, requireCapability("ar:view"), resolveCompany);

onlinePaymentsRouter.get("/", handle((req) => payments.listPayments(req.companyId!, { status: z.enum(payments.PAYMENT_STATUSES).optional().catch(undefined).parse(req.query.status) }, parsePage(req.query))));
onlinePaymentsRouter.get("/connection", handle((req) => payments.connectionStatus(req.companyId!)));
// Whoever sets this decides where customers' money goes, so it needs more than managing sales.
onlinePaymentsRouter.put("/connection", requireCapability("platform:manage"), handle((req) => payments.connect(req.companyId!, payments.connectBody.parse(req.body), actorOf(req))));
onlinePaymentsRouter.patch("/connection", requireCapability("platform:manage"), handle((req) => payments.changeAccount(req.companyId!, z.object({ financialAccountId: z.string().min(1) }).parse(req.body).financialAccountId, actorOf(req))));
onlinePaymentsRouter.delete("/connection", requireCapability("platform:manage"), handle((req) => payments.disconnect(req.companyId!, actorOf(req))));
onlinePaymentsRouter.get("/invoices/:id/link", handle((req) => payments.invoicePayLink(req.companyId!, req.params.id)));
onlinePaymentsRouter.post("/:id/check", requireCapability("ar:manage"), handle((req) => payments.checkNow(req.companyId!, req.params.id)));
onlinePaymentsRouter.post("/:id/record", requireCapability("ar:manage"), handle((req) => payments.recordPayment(req.companyId!, req.params.id, { ...payments.retryBody.parse(req.body ?? {}), actor: actorOf(req) })));
onlinePaymentsRouter.post("/:id/assign", requireCapability("ar:manage"), handle((req) => payments.assignPayment(req.companyId!, req.params.id, z.object({ invoiceId: z.string().min(1, "Choose an invoice") }).parse(req.body).invoiceId, actorOf(req))));

/** No sign-in: a signed link opens one invoice, and the provider's notifications carry their own signature. */
export const publicPaymentsRouter = Router();
const slow = rateLimit(env.nodeEnv === "test" ? 0 : 60);

publicPaymentsRouter.get("/pay/:token", slow, handle((req) => payments.publicInvoice(req.params.token)));
publicPaymentsRouter.post("/pay/:token", slow, handle((req) => payments.startPayment(req.params.token, payments.payBody.parse(req.body)), 201));
publicPaymentsRouter.get("/pay/:token/:id", slow, handle((req) => payments.publicPayment(req.params.token, req.params.id)));
publicPaymentsRouter.post("/paypack/:token", handle((req) => payments.receiveNotification(req.params.token, (req as Request & { rawBody?: Buffer }).rawBody, req.get("X-Paypack-Signature"), req.body)));
