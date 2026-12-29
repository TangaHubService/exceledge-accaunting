import { Router } from "express";
import { z } from "zod";
import type { SetupSectionKey } from "@exceledge/accounting-domain";
import {
  AuthedRequest,
  authenticateErpJwt,
  getRequestMeta,
  requireCapability,
  resolveCompany,
} from "../../middleware/auth";
import { GATED_ENTITY_TYPES } from "../approvals/approval.service";
import * as branches from "./branch.service";
import { importOpenItems, openItemsBody } from "./open-items.service";
import * as setup from "./setup.service";

export const setupRouter = Router();

setupRouter.use(authenticateErpJwt, requireCapability("setup:view"), resolveCompany);

function actor(req: AuthedRequest) {
  return {
    erpUserId: req.erpUser!.userId,
    erpRole: req.organizationRole ?? req.erpUser!.role, capabilities: req.capabilities ? [...req.capabilities] : undefined,
    meta: getRequestMeta(req),
  };
}

/** Opening balances touch both subledgers and equity, so it takes the right to prepare setup and to post. */
setupRouter.post("/open-items", requireCapability("setup:prepare"), requireCapability("journal:post"), async (req: AuthedRequest, res) => {
  try {
    res.json({ success: true, data: await importOpenItems(req.companyId!, openItemsBody.parse({ side: req.query.side, ...req.body }), actor(req)) });
  } catch (e) {
    res.status(400).json({ success: false, error: e instanceof z.ZodError ? e.issues[0].message : (e as Error).message });
  }
});

/** Called once, right after a business signs up from this app. */
setupRouter.post("/start", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({ registeredName: z.string().trim().min(2, "Enter the business name").max(200), businessEmail: z.string().trim().email("Enter a valid email").optional(), telephone: z.string().trim().max(40).optional(), registeredAddress: z.string().trim().max(500).optional() })
      .parse(req.body);
    res.json({ success: true, data: await setup.startCompany(req.companyId!, body, actor(req)) });
  } catch (e) {
    res.status(400).json({ success: false, error: e instanceof z.ZodError ? e.issues[0].message : (e as Error).message });
  }
});

setupRouter.post("/recommended", requireCapability("setup:approve"), requireCapability("setup:activate"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({ taxIdentificationNumber: z.string().trim().regex(/^\d{9}$/, "A TIN has 9 digits"), booksStart: z.string().regex(/^\d{4}-\d{2}-01$/, "Books start on the first day of a month") })
      .parse(req.body);
    res.json({ success: true, data: await setup.useRecommendedSetup(req.companyId!, body, actor(req)) });
  } catch (e) {
    res.status(400).json({ success: false, error: e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : (e as Error).message });
  }
});

setupRouter.get("/dashboard", async (req: AuthedRequest, res) => {
  const data = await setup.getSetupDashboard(req.companyId!);
  res.json({ success: true, data });
});

setupRouter.get("/branches", async (req: AuthedRequest, res) => {
  res.json({ success: true, data: await branches.listBranches(req.companyId!) });
});

setupRouter.post("/branches", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({ externalErpBranchId: z.string().trim().max(64).optional(), name: z.string().trim().min(1).max(120), code: z.string().trim().max(30).nullable().optional() })
      .parse(req.body);
    res.status(201).json({ success: true, data: await branches.createBranch(req.companyId!, body, actor(req)) });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.post("/branches/sync", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const token = (req.headers.authorization ?? "").slice("Bearer ".length);
    res.json({ success: true, data: await branches.syncBranchesFromErp(req.companyId!, token, actor(req)) });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.patch("/branches/:id", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({ name: z.string().trim().min(1).max(120).optional(), code: z.string().trim().max(30).nullable().optional(), isActive: z.boolean().optional() })
      .parse(req.body);
    res.json({ success: true, data: await branches.updateBranch(req.companyId!, req.params.id, body, actor(req)) });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.get("/snapshot", async (req: AuthedRequest, res) => {
  const data = await setup.getSectionSnapshot(req.companyId!);
  res.json({ success: true, data });
});

setupRouter.put("/profile", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        registeredName: z.string().min(1).optional(),
        tradingName: z.string().optional(),
        registrationNumber: z.string().optional(),
        taxIdentificationNumber: z.string().optional(),
        businessEmail: z.string().email().optional().or(z.literal("")),
        telephone: z.string().optional(),
        website: z.string().optional(),
        registeredAddress: z.string().optional(),
        operatingAddress: z.string().optional(),
        country: z.string().optional(),
        region: z.string().optional(),
        district: z.string().optional(),
        city: z.string().optional(),
        postalCode: z.string().optional(),
        industry: z.string().optional(),
        businessActivity: z.string().optional(),
        incorporationDate: z.string().datetime().optional().or(z.string().optional()),
        operationsStartDate: z.string().datetime().optional().or(z.string().optional()),
      })
      .parse(req.body);

    const data = await setup.upsertCompanyProfile(
      req.companyId!,
      {
        companyId: req.companyId!,
        ...body,
        businessEmail: body.businessEmail || undefined,
        incorporationDate: body.incorporationDate ? new Date(body.incorporationDate) : undefined,
        operationsStartDate: body.operationsStartDate
          ? new Date(body.operationsStartDate)
          : undefined,
      },
      actor(req),
    );
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/logo", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const { logo } = z.object({ logo: z.string().max(200_000, "The logo is too large").nullable() }).parse(req.body);
    res.json({ success: true, data: await setup.saveLogo(req.companyId!, logo, actor(req)) });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/business-info", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        businessType: z.string().optional(),
        legalStructure: z.string().optional(),
        industry: z.string().optional(),
        accountingCommencementDate: z.string().optional(),
        numberOfBranches: z.number().int().optional(),
        headOffice: z.string().optional(),
        reportingStructure: z.string().optional(),
        accountingBasis: z.literal("ACCRUAL", { error: "Only the accrual basis is supported; cash-basis reports are not available yet" }).optional(),
        reportingFramework: z
          .enum(["IFRS", "IFRS_SME", "IPSAS", "LOCAL_GAAP", "INTERNAL"])
          .optional(),
        defaultLanguage: z.string().optional(),
        dateFormat: z.string().optional(),
        numberFormat: z.string().optional(),
        timeZone: z.string().optional(),
      })
      .parse(req.body);

    const data = await setup.upsertBusinessInfo(
      req.companyId!,
      {
        ...body,
        accountingCommencementDate: body.accountingCommencementDate
          ? new Date(body.accountingCommencementDate)
          : undefined,
      },
      actor(req),
    );
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.post("/financial-years", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        name: z.string().min(1),
        startDate: z.string(),
        endDate: z.string(),
        periodFrequency: z.enum(["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "ANNUAL", "CUSTOM"]),
        closingPolicy: z.string().optional(),
        isCurrent: z.boolean().optional(),
      })
      .parse(req.body);
    const data = await setup.createFinancialYearWithPeriods(req.companyId!, body, actor(req));
    res.status(201).json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/currency", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        functionalCurrency: z.string().min(3).max(3),
        reportingCurrency: z.string().optional(),
        multiCurrencyEnabled: z.boolean().optional(),
        currencySymbol: z.string().optional(),
        displayFormat: z.string().optional(),
        decimalPrecision: z.number().int().min(0).max(6).optional(),
        exchangeRateSource: z.string().optional(),
        exchangeRateUpdateFrequency: z.string().optional(),
      })
      .parse(req.body);
    const data = await setup.upsertCurrency(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/policies", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        accountingBasis: z.literal("ACCRUAL", { error: "Only the accrual basis is supported; cash-basis reports are not available yet" }).optional(),
        inventoryValuationMethod: z
          .enum(["FIFO", "WEIGHTED_AVERAGE", "SPECIFIC_IDENTIFICATION"])
          .optional(),
        depreciationPolicy: z.string().optional(),
        revenueRecognitionMethod: z.string().optional(),
        expenseRecognitionMethod: z.string().optional(),
        badDebtPolicy: z.string().optional(),
        fxRevaluationPolicy: z.string().optional(),
        documentRetentionPeriod: z.string().optional(),
        materialityThreshold: z.number().optional(),
        roundingPolicy: z.string().optional(),
        periodClosingPolicy: z.string().optional(),
      })
      .parse(req.body);
    const data = await setup.upsertPolicies(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/localization", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        countryOfRegistration: z.string().min(2),
        localizationPackage: z.string().min(2),
        taxAuthority: z.string().optional(),
        taxRegistrationNumbers: z.record(z.string(), z.string()).optional(),
        taxpayerCategory: z.string().optional(),
        taxFilingFrequency: z.string().optional(),
        electronicInvoicingRequired: z.boolean().optional(),
        governmentIntegrationStatus: z.string().optional(),
        payrollCompliancePackage: z.string().optional(),
        defaultTaxCodes: z.any().optional(),
      })
      .parse(req.body);
    const data = await setup.upsertLocalization(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.post(
  "/default-accounts/ensure",
  requireCapability("setup:prepare"),
  async (req: AuthedRequest, res) => {
    try {
      const data = await setup.completeDefaultAccounts(req.companyId!, actor(req));
      res.json({ success: true, data });
    } catch (e) {
      res.status(400).json({ success: false, error: (e as Error).message });
    }
  },
);

setupRouter.put("/inventory-settings", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        valuationMethod: z
          .enum(["FIFO", "WEIGHTED_AVERAGE", "SPECIFIC_IDENTIFICATION"])
          .optional(),
        stockOwner: z.enum(["ERP", "ACCOUNTING"]).optional(),
        automaticCogsPosting: z.boolean().optional(),
        negativeInventoryPolicy: z.enum(["PREVENT", "WARN", "ALLOW"]).optional(),
        adjustmentRequiresApproval: z.boolean().optional(),
        stockCountRequiresApproval: z.boolean().optional(),
      })
      .parse(req.body);
    const data = await setup.upsertInventorySettings(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/party-defaults", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        customerPaymentTerms: z.string().optional(),
        defaultCreditLimit: z.number().optional(),
        defaultCustomerCurrency: z.string().optional(),
        defaultSalesTaxCode: z.string().optional(),
        supplierPaymentTerms: z.string().optional(),
        defaultSupplierCurrency: z.string().optional(),
        supplierApprovalRequired: z.boolean().optional(),
        withholdingTaxStatus: z.string().optional(),
      })
      .parse(req.body);
    const data = await setup.upsertPartyDefaults(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/banking", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        defaultReceiptMethod: z.string().optional(),
        defaultPaymentMethod: z.string().optional(),
        bankReconciliationMethod: z.string().optional(),
        paymentMethodAccountMap: z.record(z.string(), z.string()).optional(),
      })
      .parse(req.body);
    const data = await setup.upsertBankingSettings(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.post(
  "/numbering/ensure",
  requireCapability("setup:prepare"),
  async (req: AuthedRequest, res) => {
    try {
      const data = await setup.ensureNumberSequences(req.companyId!, actor(req));
      res.json({ success: true, data });
    } catch (e) {
      res.status(400).json({ success: false, error: (e as Error).message });
    }
  },
);

const datePolicy = z
  .string()
  .transform((v) => v.toUpperCase())
  .pipe(z.enum(["ALLOW", "REQUIRE_APPROVAL", "BLOCK"]));

setupRouter.get("/numbering", async (req: AuthedRequest, res) => {
  const data = await setup.listNumberSequences(req.companyId!);
  res.json({ success: true, data });
});

setupRouter.put("/numbering/:documentType", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        prefix: z.string().min(1).max(12).optional(),
        includeYear: z.boolean().optional(),
        includeMonth: z.boolean().optional(),
        includeBranch: z.boolean().optional(),
        sequenceLength: z.number().int().optional(),
        resetFrequency: z.string().optional(),
        startingNumber: z.number().int().optional(),
      })
      .parse(req.body);
    const data = await setup.updateNumberSequence(req.companyId!, req.params.documentType.toUpperCase(), body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/default-accounts", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z.record(z.string(), z.string().min(1).nullable()).parse(req.body);
    const data = await setup.updateDefaultAccounts(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/financial-years/:id", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z.object({ name: z.string().optional(), isCurrent: z.boolean().optional() }).parse(req.body);
    const data = await setup.updateFinancialYear(req.companyId!, req.params.id, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.get("/opening-balances", async (req: AuthedRequest, res) => {
  const data = await setup.listOpeningBalances(req.companyId!);
  res.json({ success: true, data });
});

setupRouter.post("/opening-balances/:id/approve", requireCapability("setup:approve"), async (req: AuthedRequest, res) => {
  try {
    const data = await setup.approveOpeningBalances(req.companyId!, req.params.id, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.post("/opening-balances/:id/post", requireCapability("setup:approve"), async (req: AuthedRequest, res) => {
  try {
    const data = await setup.postOpeningBalances(req.companyId!, req.params.id, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.put("/approvals", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        automaticPostingEnabled: z.boolean().optional(),
        manualPostingRequired: z.boolean().optional(),
        approvalWorkflowEnabled: z.boolean().optional(),
        approvalLevels: z.number().int().min(1).max(5).optional(),
        amountBasedApprovalLimits: z.any().optional(),
        backdatedTransactionPolicy: datePolicy.optional(),
        futureDatedTransactionPolicy: datePolicy.optional(),
        transactionEditingPolicy: z.string().optional(),
        transactionDeletionPolicy: z.string().optional(),
        supportingDocumentRequired: z.boolean().optional(),
        periodLockEnforcement: z.boolean().optional(),
        requireDifferentPoster: z.boolean().optional(),
        approvalRequiredFor: z.array(z.enum(GATED_ENTITY_TYPES)).optional(),
        closeApprovalRequired: z.boolean().optional(),
        budgetControl: z.enum(["OFF", "WARN", "BLOCK"]).optional(),
      })
      .parse(req.body);
    const data = await setup.upsertApprovalControls(req.companyId!, body, actor(req));
    res.json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.post("/opening-balances", requireCapability("setup:prepare"), async (req: AuthedRequest, res) => {
  try {
    const body = z
      .object({
        name: z.string().min(1),
        lines: z
          .array(
            z.object({
              accountId: z.string().optional(),
              memo: z.string().optional(),
              debit: z.number().nonnegative(),
              credit: z.number().nonnegative(),
              partyType: z.enum(["CUSTOMER", "SUPPLIER"]).optional(),
              partyRef: z.string().optional(),
            }),
          )
          .min(1),
      })
      .parse(req.body);
    const data = await setup.saveOpeningBalances(req.companyId!, body, actor(req));
    res.status(201).json({ success: true, data });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});

setupRouter.post(
  "/sections/:sectionKey/approve",
  requireCapability("setup:approve"),
  async (req: AuthedRequest, res) => {
    try {
      const sectionKey = req.params.sectionKey as SetupSectionKey;
      const data = await setup.approveSection(req.companyId!, sectionKey, actor(req));
      res.json({ success: true, data });
    } catch (e) {
      res.status(400).json({ success: false, error: (e as Error).message });
    }
  },
);

setupRouter.get("/activation/validate", async (req: AuthedRequest, res) => {
  const data = await setup.evaluateAndPersistActivation(req.companyId!);
  res.json({ success: true, data });
});

setupRouter.post("/activation/activate", requireCapability("setup:activate"), async (req: AuthedRequest, res) => {
  try {
    const data = await setup.activateAccounting(req.companyId!, actor(req));
    res.json({
      success: true,
      data,
      message:
        "Accounting environment activated successfully. Transactions may now be processed and posted.",
    });
  } catch (e) {
    res.status(400).json({ success: false, error: (e as Error).message });
  }
});
