import { Router } from "express";
import { z } from "zod";
import { actorOf, handle } from "../../lib/http";
import { parsePage } from "../../lib/pagination";
import { authenticateErpJwt, can, requireCapability, resolveCompany } from "../../middleware/auth";
import { parseRecipients } from "../ar/customer-email.service";
import * as emails from "./outbound-email.service";

/** Emails sent in the background: what went out, what is waiting and what failed. */
export const emailsRouter = Router();
emailsRouter.use(authenticateErpJwt, requireCapability("ar:view"), resolveCompany);

emailsRouter.get(
  "/",
  handle((req) => {
    const status = z.enum(["PENDING", "SENT", "FAILED"]).optional().parse(typeof req.query.status === "string" && req.query.status ? req.query.status : undefined);
    const { page, pageSize } = parsePage(req.query, { defaultSize: 25, maxSize: 200 });
    return emails.listOutboundEmails(req.companyId!, { status, page, pageSize });
  }),
);
emailsRouter.post(
  "/:id/resend",
  requireCapability("ar:manage"),
  handle((req) => {
    const { to } = z.object({ to: z.string().trim().max(500).optional() }).parse(req.body ?? {});
    return emails.resendEmail(req.companyId!, req.params.id, { to: parseRecipients(to) || undefined }, actorOf(req), (c) => can(req, c));
  }),
);
