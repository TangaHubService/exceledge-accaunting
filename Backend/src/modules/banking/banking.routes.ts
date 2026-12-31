import { documentLocation } from "../../lib/dimensions";
import { FINANCIAL_ACCOUNT_KINDS, STATEMENT_FORMATS } from "@exceledge/accounting-domain";
import { type Response, Router } from "express";
import { z } from "zod";
import { AuthedRequest, authenticateErpJwt, getRequestMeta, requireCapability, resolveCompany } from "../../middleware/auth";
import * as banking from "./banking.service";
import * as rules from "./rules.service";
import * as recon from "./reconciliation.service";
import { inTransaction } from "../../lib/prisma";
import { workbookToCsv } from "../../lib/workbook";

export const bankingRouter = Router();

bankingRouter.use(authenticateErpJwt, requireCapability("bank:view"), resolveCompany);

function actor(req: AuthedRequest) {
  return { erpUserId: req.erpUser!.userId, erpRole: req.organizationRole ?? req.erpUser?.role, capabilities: req.capabilities ? [...req.capabilities] : undefined, meta: getRequestMeta(req) };
}

function fail(res: Response, e: unknown, status = 400) {
  const message = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(".") || "request"}: ${i.message}`).join("; ") : (e as Error).message;
  res.status(status).json({ success: false, error: message });
}

type Handler = (req: AuthedRequest) => Promise<unknown>;
const handle = (fn: Handler, status = 200) => async (req: AuthedRequest, res: Response) => {
  try {
    const data = req.method === "GET" ? await fn(req) : await inTransaction(async () => fn(req));
    res.status(status).json({ success: true, data });
  } catch (e) {
    fail(res, e);
  }
};

const str = (q: unknown) => (typeof q === "string" && q.trim() ? q.trim() : undefined);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use a yyyy-mm-dd date");
const text = (max = 500) => z.string().trim().max(max).optional();
const money = z.number().positive().max(1e13);
const allocation = z.object({ accountId: z.string().min(1), amount: money, description: text(300), costCentre: text(80), project: text(80) });
const METHODS = ["CASH", "BANK_TRANSFER", "MOBILE_MONEY", "CHEQUE", "EFT", "CARD", "OTHER"] as const;

const moneyBody = z.object({
  financialAccountId: z.string().min(1),
  transactionDate: day,
  lines: z.array(allocation).min(1).max(50).optional(),
  amount: money.optional(),
  customerId: z.string().min(1).optional(),
  supplierId: z.string().min(1).optional(),
  allocations: z.array(z.object({ documentId: z.string().min(1), amount: money })).max(100).optional(),
  kind: z.enum(["RECEIPT", "PAYMENT", "BANK_CHARGE", "INTEREST"]).optional(),
  method: z.enum(METHODS).optional(),
  reference: text(120),
  chequeNumber: text(40),
  partyType: text(40),
  partyName: text(200),
  /** Shows the payment on this customer's profile (refund receipts); posts nothing to receivables. */
  relatedCustomerId: z.string().min(1).optional(),
  description: text(),
  ...documentLocation,
});

/* Dashboard, accounts, reports */

bankingRouter.get("/dashboard", handle((req) => banking.bankingDashboard(req.companyId!)));
bankingRouter.get("/cash-position", handle((req) => banking.cashPosition(req.companyId!, str(req.query.asOf))));
bankingRouter.get("/cash-held", handle((req) => banking.cashHeld(req.companyId!)));
bankingRouter.get("/accounts", handle((req) => banking.listFinancialAccounts(req.companyId!, { includeInactive: req.query.all === "1" })));
bankingRouter.get("/accounts/:id", handle((req) => banking.getFinancialAccount(req.companyId!, req.params.id)));
bankingRouter.get("/accounts/:id/cashbook", handle((req) => banking.cashbook(req.companyId!, req.params.id, { from: str(req.query.from), to: str(req.query.to) })));

bankingRouter.post(
  "/accounts",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z
      .object({
        kind: z.enum(FINANCIAL_ACCOUNT_KINDS),
        name: z.string().trim().min(1).max(120),
        accountNumber: text(60),
        bankName: text(120),
        branchName: text(120),
        swiftCode: z.string().trim().regex(/^[A-Za-z0-9]{8}([A-Za-z0-9]{3})?$/, "SWIFT code is 8 or 11 letters and digits").optional(),
        provider: text(60),
        currency: z.string().length(3).optional(),
        glAccountId: z.string().optional(),
        openingBalance: z.number().min(-1e13).max(1e13).optional(),
        dateOpened: day,
        reconcileFrom: day.optional(),
        allowOverdraft: z.boolean().optional(),
        custodian: text(120),
        notes: text(2000),
      })
      .parse(req.body);
    return banking.createFinancialAccount(req.companyId!, body, actor(req));
  }, 201),
);

bankingRouter.patch(
  "/accounts/:id",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        accountNumber: text(60),
        bankName: text(120),
        branchName: text(120),
        swiftCode: z.string().trim().regex(/^[A-Za-z0-9]{8}([A-Za-z0-9]{3})?$/, "SWIFT code is 8 or 11 letters and digits").optional(),
        provider: text(60),
        allowOverdraft: z.boolean().optional(),
        custodian: text(120),
        notes: text(2000),
        reconcileFrom: day.optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);
    return banking.updateFinancialAccount(req.companyId!, req.params.id, body, actor(req));
  }),
);

/* Transactions */

bankingRouter.get(
  "/transactions",
  handle((req) =>
    banking.listTransactions(req.companyId!, {
      financialAccountId: str(req.query.accountId),
      kind: str(req.query.kind),
      from: str(req.query.from),
      to: str(req.query.to),
      q: str(req.query.q),
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.pageSize) || 50,
    }),
  ),
);
bankingRouter.get("/undeposited", handle((req) => banking.undepositedReceipts(req.companyId!)));
bankingRouter.get("/transactions/:id", handle((req) => banking.getTransaction(req.companyId!, req.params.id)));

bankingRouter.post("/receipts", requireCapability("bank:manage"), handle(async (req) => {
    const body = moneyBody.extend({ cashBack: z.object({ toAccountId: z.string().min(1), amount: money, description: text() }).optional(), receiptIds: z.array(z.string().min(1)).max(500).optional() }).parse(req.body);
    const { cashBack, ...receipt } = body;
    const saved = await banking.depositMoney(req.companyId!, receipt, actor(req));
    // Same transaction: a deposit is never left without the cash taken back from it.
    if (cashBack) await banking.transferFunds(req.companyId!, { fromAccountId: body.financialAccountId, transactionDate: body.transactionDate, ...cashBack }, actor(req));
    return saved;
  }, 201));
bankingRouter.post("/payments", requireCapability("bank:manage"), handle((req) => banking.makePayment(req.companyId!, moneyBody.parse(req.body), actor(req)), 201));

bankingRouter.post(
  "/transfers",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z
      .object({
        fromAccountId: z.string().min(1),
        toAccountId: z.string().min(1),
        transactionDate: day,
        amount: money,
        fee: z.number().min(0).max(1e13).optional(),
        reference: text(120),
        chequeNumber: text(40),
        description: text(),
      })
      .parse(req.body);
    return banking.transferFunds(req.companyId!, body, actor(req));
  }, 201),
);

bankingRouter.post(
  "/cash-counts",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z
      .object({ financialAccountId: z.string().min(1), countDate: day, counted: z.number().min(0).max(1e13), overShortAccountId: z.string().optional(), description: text() })
      .parse(req.body);
    return banking.recordCashCount(req.companyId!, body, actor(req));
  }, 201),
);

bankingRouter.post(
  "/transactions/:id/reverse",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z.object({ reason: z.string().trim().min(3).max(300), reversalDate: day.optional() }).parse(req.body);
    return banking.reverseTransaction(req.companyId!, req.params.id, body, actor(req));
  }),
);

/* Statements and matching */

const upload = z.object({
  fileName: z.string().trim().min(1).max(200),
  /** The file as text, or as base64 when it is an Excel workbook. */
  content: z.string().min(1).max(7_000_000),
  encoding: z.enum(["text", "base64"]).default("text"),
  format: z.enum(STATEMENT_FORMATS).optional(),
  dateOrder: z.enum(["DMY", "MDY"]).optional(),
});

async function statementUpload(input: unknown) {
  const { encoding, ...file } = upload.parse(input);
  if (encoding === "text") return file;
  return { ...file, content: await workbookToCsv(Buffer.from(file.content, "base64")), format: "CSV" as const, dateOrder: "DMY" as const };
}

bankingRouter.get("/accounts/:id/statements", handle((req) => recon.listStatements(req.companyId!, req.params.id)));
bankingRouter.post("/accounts/:id/statements/preview", requireCapability("bank:manage"), handle(async (req) => recon.previewStatement(req.companyId!, req.params.id, await statementUpload(req.body))));
bankingRouter.post("/accounts/:id/statements", requireCapability("bank:manage"), async (req: AuthedRequest, res) => {
  try {
    const body = await statementUpload(req.body);
    const data = await inTransaction(() => recon.importStatement(req.companyId!, req.params.id, body, actor(req)));
    // The statement is saved by now; a rule that can't post must not undo it.
    const ruled = await rules.autoPostAfterImport(req.companyId!, req.params.id, actor(req)).catch((e) => (console.error("[bank rules]", e), null));
    res.status(201).json({ success: true, data: ruled ? { ...data, rules: ruled } : data });
  } catch (e) {
    fail(res, e);
  }
});
bankingRouter.delete("/statements/:id", requireCapability("bank:manage"), handle((req) => recon.deleteStatement(req.companyId!, req.params.id, actor(req))));

bankingRouter.get("/accounts/:id/matching", handle((req) => recon.matchingWorkspace(req.companyId!, req.params.id, { until: str(req.query.until) })));
bankingRouter.post("/accounts/:id/auto-match", requireCapability("bank:manage"), handle((req) => recon.autoMatch(req.companyId!, req.params.id, actor(req))));
bankingRouter.post(
  "/accounts/:id/matches",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z.object({ lineIds: z.array(z.string()).max(200).default([]), entryIds: z.array(z.string()).max(200).default([]) }).parse(req.body);
    return recon.createMatch(req.companyId!, req.params.id, body, actor(req));
  }, 201),
);
bankingRouter.post(
  "/accounts/:id/cleared",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const { entryIds } = z.object({ entryIds: z.array(z.string()).min(1).max(500) }).parse(req.body);
    return recon.clearEntries(req.companyId!, req.params.id, entryIds, actor(req));
  }, 201),
);
bankingRouter.delete("/matches/:id", requireCapability("bank:manage"), handle((req) => recon.removeMatch(req.companyId!, req.params.id, actor(req))));
bankingRouter.get("/statement-lines/:id/suggestions", handle((req) => recon.suggestionsForLine(req.companyId!, req.params.id)));
bankingRouter.post(
  "/statement-lines/:id/record",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z.object({ kind: z.enum(["BANK_CHARGE", "INTEREST", "OTHER"]).optional(), accountId: z.string().optional(), description: text() }).parse(req.body);
    return recon.recordStatementLine(req.companyId!, req.params.id, body, actor(req));
  }, 201),
);

/* Bank rules */

bankingRouter.get("/rules", handle((req) => rules.listRules(req.companyId!)));
bankingRouter.post("/rules", requireCapability("bank:manage"), handle((req) => rules.createRule(req.companyId!, rules.ruleBody.parse(req.body), actor(req)), 201));
bankingRouter.post("/rules/preview", requireCapability("bank:manage"), handle((req) => rules.previewRule(req.companyId!, rules.ruleBody.parse(req.body))));
bankingRouter.put("/rules/:id", requireCapability("bank:manage"), handle((req) => rules.updateRule(req.companyId!, req.params.id, rules.ruleBody.parse(req.body), actor(req))));
bankingRouter.delete("/rules/:id", requireCapability("bank:manage"), handle((req) => rules.deleteRule(req.companyId!, req.params.id, actor(req))));
// Each line posts in its own transaction, so one refusal doesn't undo the others.
bankingRouter.post("/rules/:id/apply", requireCapability("bank:manage"), async (req: AuthedRequest, res) => {
  try {
    res.json({ success: true, data: await rules.applyRules(req.companyId!, { ruleId: req.params.id }, actor(req)) });
  } catch (e) {
    fail(res, e);
  }
});

/* Reconciliation */

bankingRouter.get("/reconciliations", handle((req) => recon.reconciliationOverview(req.companyId!)));
bankingRouter.get("/reconciliations/:id", handle((req) => recon.getReconciliation(req.companyId!, req.params.id)));
bankingRouter.get(
  "/accounts/:id/statement-balance",
  handle(async (req) => {
    const date = day.parse(req.query.date);
    return recon.statementBalanceAt(req.companyId!, req.params.id, date);
  }),
);
bankingRouter.post(
  "/reconciliations",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z.object({ financialAccountId: z.string().min(1), statementDate: day, statementBalance: z.number().min(-1e13).max(1e13), notes: text(2000) }).parse(req.body);
    return recon.startReconciliation(req.companyId!, body, actor(req));
  }, 201),
);
bankingRouter.patch(
  "/reconciliations/:id",
  requireCapability("bank:manage"),
  handle(async (req) => {
    const body = z.object({ statementBalance: z.number().min(-1e13).max(1e13).optional(), notes: text(2000) }).parse(req.body);
    return recon.updateReconciliation(req.companyId!, req.params.id, body, actor(req));
  }),
);
bankingRouter.post("/reconciliations/:id/review", requireCapability("bank:manage"), handle((req) => recon.reviewReconciliation(req.companyId!, req.params.id, actor(req))));
bankingRouter.post("/reconciliations/:id/approve", requireCapability("bank:approve"), handle((req) => recon.approveReconciliation(req.companyId!, req.params.id, actor(req))));
bankingRouter.post("/reconciliations/:id/complete", requireCapability("bank:approve"), handle((req) => recon.completeReconciliation(req.companyId!, req.params.id, actor(req))));
bankingRouter.post("/reconciliations/:id/reopen", requireCapability("bank:manage"), handle((req) => recon.reopenReconciliation(req.companyId!, req.params.id, actor(req))));
bankingRouter.delete("/reconciliations/:id", requireCapability("bank:manage"), handle((req) => recon.discardReconciliation(req.companyId!, req.params.id, actor(req))));
