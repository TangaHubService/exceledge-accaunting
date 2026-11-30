import { Router, type Response } from "express";
import { z } from "zod";
import { sendPdf } from "../../lib/http-documents";
import { prisma } from "../../lib/prisma";
import { AuthedRequest, authenticate, can, getRequestMeta, requireCapability, resolveCompany } from "../../middleware/auth";
import * as sales from "./sales-settings.service";

/** What Sales settings turn on: price rules, progress invoicing, delivery and invoice links. */
export const salesRouter = Router();
salesRouter.use(authenticate, requireCapability("ar:view"), resolveCompany);

const actor = (req: AuthedRequest, creditOverride?: boolean) => ({
  erpUserId: req.erpUser!.userId,
  erpRole: req.organizationRole ?? req.erpUser?.role,
  allowCreditOverride: Boolean(creditOverride) && can(req, "ar:credit-override"),
  meta: getRequestMeta(req),
});

function fail(res: Response, e: unknown) {
  const err = e as Error & { status?: number };
  const status = err instanceof z.ZodError ? 400 : err.status ?? 400;
  res.status(status).json({ success: false, error: err instanceof z.ZodError ? err.issues.map((i) => i.message).join("; ") : err.message });
}

salesRouter.get("/price-rules", async (req: AuthedRequest, res) => {
  try {
    res.json({ success: true, data: await sales.listPriceRules(req.companyId!) });
  } catch (e) {
    fail(res, e);
  }
});

salesRouter.post("/price-rules", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    res.status(201).json({ success: true, data: await sales.createPriceRule(req.companyId!, sales.priceRuleBody.parse(req.body), actor(req)) });
  } catch (e) {
    fail(res, e);
  }
});

salesRouter.delete("/price-rules/:id", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    res.json({ success: true, data: await sales.deletePriceRule(req.companyId!, req.params.id, actor(req)) });
  } catch (e) {
    fail(res, e);
  }
});

salesRouter.get("/price", async (req: AuthedRequest, res) => {
  try {
    const q = z.object({ itemId: z.string().min(1), customerId: z.string().optional() }).parse(req.query);
    res.json({ success: true, data: await sales.priceFor(req.companyId!, q) });
  } catch (e) {
    fail(res, e);
  }
});

salesRouter.get("/estimates/:id/progress", async (req: AuthedRequest, res) => {
  try {
    res.json({ success: true, data: await sales.estimateProgress(req.companyId!, req.params.id) });
  } catch (e) {
    fail(res, e);
  }
});

salesRouter.post("/estimates/:id/progress-invoice", requireCapability("ar:manage"), async (req: AuthedRequest, res) => {
  try {
    const body = sales.progressBody.parse(req.body);
    res.status(201).json({ success: true, data: await sales.progressInvoice(req.companyId!, req.params.id, body, actor(req, body.creditOverride)) });
  } catch (e) {
    fail(res, e);
  }
});

/** Marks an invoice printed or sent, taking it off the "print later" or "send later" list. */
salesRouter.post("/invoices/:id/delivered", requireCapability("ar:manage"), async (req: AuthedRequest, res) => {
  try {
    const { how } = z.object({ how: z.enum(["PRINTED", "SENT"]) }).parse(req.body);
    const done = await prisma.arInvoice.updateMany({ where: { id: req.params.id, companyId: req.companyId! }, data: { deliveryStatus: how } });
    if (!done.count) return void res.status(404).json({ success: false, error: "Invoice does not exist" });
    res.json({ success: true, data: { id: req.params.id, deliveryStatus: how } });
  } catch (e) {
    fail(res, e);
  }
});

/** The link a customer can open without signing in, when Sales settings send invoices as links. */
salesRouter.get("/invoices/:id/link", async (req: AuthedRequest, res) => {
  try {
    if ((await sales.salesPrefs(req.companyId!)).emailFormat === "PDF attachment") return void res.status(409).json({ success: false, error: "Turn on invoice links under Online delivery in Sales settings first" });
    const invoice = await prisma.arInvoice.findFirst({ where: { id: req.params.id, companyId: req.companyId! }, select: { id: true, status: true } });
    if (!invoice) return void res.status(404).json({ success: false, error: "Invoice does not exist" });
    if (invoice.status !== "POSTED") return void res.status(409).json({ success: false, error: "A void invoice has no link" });
    res.json({ success: true, data: { url: sales.invoiceLink(invoice.id) } });
  } catch (e) {
    fail(res, e);
  }
});

/** No sign-in: the signed token is the only key, and it opens one posted invoice's PDF. */
export const publicRouter = Router();

publicRouter.get("/invoices/:token.pdf", async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex");
    sendPdf(res, await sales.publicInvoicePdf(req.params.token));
  } catch {
    res.status(404).json({ success: false, error: "This invoice link isn't valid any more" });
  }
});
