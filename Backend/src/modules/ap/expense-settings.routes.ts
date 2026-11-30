import { Router, type Response } from "express";
import { z } from "zod";
import { expensePrefs } from "../../lib/company-settings";
import { sendPdf } from "../../lib/http-documents";
import { mailConfigured } from "../../lib/mailer";
import { AuthedRequest, authenticate, getRequestMeta, requireCapability, resolveCompany } from "../../middleware/auth";
import * as purchases from "./expense-settings.service";

/** What Expenses settings turn on: costs by customer, billable expenses, and supplier emails. */
export const purchasesRouter = Router();
purchasesRouter.use(authenticate, resolveCompany);

const actor = (req: AuthedRequest) => ({ erpUserId: req.erpUser!.userId, erpRole: req.organizationRole ?? req.erpUser?.role, meta: getRequestMeta(req) });
const emailBody = z.object({ to: z.string().max(500).optional(), message: z.string().max(4000).optional() });

function fail(res: Response, e: unknown) {
  const err = e as Error & { status?: number };
  if (err instanceof z.ZodError) return void res.status(400).json({ success: false, error: err.issues.map((i) => i.message).join("; ") });
  res.status(err.status ?? 400).json({ success: false, error: err.message });
}

purchasesRouter.get("/settings", async (req: AuthedRequest, res) => {
  try {
    const p = await expensePrefs(req.companyId!);
    res.json({ success: true, data: { ...p, message: undefined, hasMessage: Boolean(p.message) } });
  } catch (e) {
    fail(res, e);
  }
});

purchasesRouter.get("/customers/:id/costs", requireCapability("ar:view"), async (req: AuthedRequest, res) => {
  try {
    res.json({ success: true, data: await purchases.customerCosts(req.companyId!, req.params.id) });
  } catch (e) {
    fail(res, e);
  }
});

purchasesRouter.get("/customers/:id/unbilled", requireCapability("ar:view"), async (req: AuthedRequest, res) => {
  try {
    res.json({ success: true, data: await purchases.unbilledCosts(req.companyId!, req.params.id) });
  } catch (e) {
    fail(res, e);
  }
});

purchasesRouter.get("/purchase-orders/:id/pdf", requireCapability("ap:view"), async (req: AuthedRequest, res) => {
  try {
    const { filename, pdf } = await purchases.purchaseOrderPdf(req.companyId!, req.params.id);
    sendPdf(res, { filename, pdf });
  } catch (e) {
    fail(res, e);
  }
});

purchasesRouter.post("/purchase-orders/:id/email", requireCapability("ap:manage"), async (req: AuthedRequest, res) => {
  try {
    if (!mailConfigured()) return void res.status(503).json({ success: false, error: "Email isn't set up on the server" });
    res.json({ success: true, data: await purchases.emailPurchaseOrder(req.companyId!, req.params.id, emailBody.parse(req.body ?? {}), actor(req)) });
  } catch (e) {
    fail(res, e);
  }
});

purchasesRouter.post("/payments/:id/email", requireCapability("ap:manage"), async (req: AuthedRequest, res) => {
  try {
    if (!mailConfigured()) return void res.status(503).json({ success: false, error: "Email isn't set up on the server" });
    res.json({ success: true, data: await purchases.emailRemittance(req.companyId!, req.params.id, emailBody.parse(req.body ?? {}), actor(req)) });
  } catch (e) {
    fail(res, e);
  }
});
