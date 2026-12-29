import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import {
  type AccountingCapability,
  hasCapability,
} from "@exceledge/accounting-domain";
import { env } from "../config/env";
import { PRACTICE_HEADER, practiceIdFor } from "../lib/practice";
import { prisma } from "../lib/prisma";
import { effectiveAccess } from "../modules/users/access.service";

export interface ErpTokenPayload {
  userId: number;
  email: string;
  role?: string;
  activeOrganizationId?: number;
  organizationIds?: number[];
  organizationId?: number | number[];
  activeBranchId?: number | null;
  branchIds?: number[];
}

/** What an API key may be allowed to do. The `:manage` ones work only on the routes in `API_KEY_WRITES`. */
export const API_KEY_SCOPES = ["report:view", "gl:view", "ar:view", "ap:view", "expense:view", "ar:manage", "ap:manage", "expense:manage"] as const satisfies readonly AccountingCapability[];
/** Creating records needs reading them, so each write scope brings its read scope. */
export const READ_FOR_WRITE: Partial<Record<ApiKeyScope, ApiKeyScope>> = { "ar:manage": "ar:view", "ap:manage": "ap:view", "expense:manage": "expense:view" };

/**
 * The only changes an API key can make: adding and correcting contacts, and recording documents. Voiding, refunds,
 * write-offs, settings and approvals stay with people. Expenses are saved for a person to approve and post.
 */
export const API_KEY_WRITES: Array<{ method: "POST" | "PATCH"; path: string; scope: ApiKeyScope; summary: string }> = [
  { method: "POST", path: "/api/v1/ar/customers", scope: "ar:manage", summary: "Add a customer" },
  { method: "PATCH", path: "/api/v1/ar/customers/:id", scope: "ar:manage", summary: "Change a customer" },
  { method: "POST", path: "/api/v1/ar/invoices", scope: "ar:manage", summary: "Create and post an invoice" },
  { method: "POST", path: "/api/v1/ar/receipts", scope: "ar:manage", summary: "Record a customer payment" },
  { method: "POST", path: "/api/v1/ar/credit-notes", scope: "ar:manage", summary: "Create a credit note" },
  { method: "POST", path: "/api/v1/ap/suppliers", scope: "ap:manage", summary: "Add a supplier" },
  { method: "PATCH", path: "/api/v1/ap/suppliers/:id", scope: "ap:manage", summary: "Change a supplier" },
  { method: "POST", path: "/api/v1/ap/bills", scope: "ap:manage", summary: "Create a bill" },
  { method: "POST", path: "/api/v1/expenses", scope: "expense:manage", summary: "Create a draft expense" },
];
const WRITE_ROUTES = API_KEY_WRITES.map((w) => ({ ...w, match: new RegExp(`^${w.path.replace(/:\w+/g, "[\\w-]+")}/?$`) }));
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export interface AuthedRequest extends Request {
  erpUser?: ErpTokenPayload;
  organizationRole?: string;
  /** Effective accounting capabilities: custom role in this company, else the ERP role's. */
  capabilities?: Set<string>;
  customRole?: { id: string; name: string } | null;
  companyId?: string;
  apiKey?: { id: string; scopes: string[] };
}

/** One permission check for every route: API key scopes, else the person's effective access. */
export function can(req: AuthedRequest, capability: AccountingCapability) {
  if (req.apiKey) return req.apiKey.scopes.includes(capability);
  if (req.capabilities) return req.capabilities.has(capability);
  return hasCapability(req.organizationRole ?? req.erpUser?.role, capability);
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest();
}

function presentedApiKey(req: Request) {
  const header = req.header("x-api-key");
  if (header) return header.trim();
  const auth = req.headers.authorization;
  return auth?.startsWith("ApiKey ") ? auth.slice("ApiKey ".length).trim() : undefined;
}

/** The live API key a request presents, if any. */
export async function findApiKey(req: Request) {
  const token = presentedApiKey(req);
  if (!token) return null;
  const candidates = await prisma.apiCredential.findMany({ where: { prefix: token.slice(0, 8) } });
  const presented = sha256(token);
  const match = candidates.find((c) => {
    const stored = Buffer.from(c.tokenHash, "hex");
    return stored.length === presented.length && timingSafeEqual(stored, presented);
  });
  return !match || match.revokedAt || (match.expiresAt && match.expiresAt <= new Date()) ? null : match;
}

/** Accepts an ERP user token, or a company API key on reads and on the few writes a key may make. */
export async function authenticate(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!presentedApiKey(req)) return authenticateErpJwt(req, res, next);
  const match = await findApiKey(req);
  if (!match) return res.status(401).json({ success: false, error: "Invalid, revoked or expired API key" });
  const path = req.originalUrl.split("?")[0];
  if (req.method !== "GET") {
    if (!WRITE_ROUTES.some((w) => w.method === req.method && w.match.test(path))) return res.status(403).json({ success: false, error: "API keys can't do this. The API reference lists what they can" });
    // Without it, a caller that repeats a request after a lost answer would post twice.
    if (req.method === "POST" && !req.header("idempotency-key")) return res.status(400).json({ success: false, error: "Send an Idempotency-Key header, a new one for each record" });
  }
  const now = new Date();
  const usage = await prisma.apiKeyUsage.create({
    data: { credentialId: match.id, companyId: match.companyId, method: req.method, path: req.originalUrl.split("?")[0].slice(0, 300), ipAddress: req.ip },
  });
  const recent = await prisma.apiKeyUsage.count({ where: { credentialId: match.id, createdAt: { gt: new Date(now.getTime() - 60_000) } } });
  if (recent > match.rateLimitPerMinute) {
    await prisma.apiKeyUsage.update({ where: { id: usage.id }, data: { status: 429 } });
    res.setHeader("Retry-After", "60");
    return res.status(429).json({ success: false, error: `Rate limit of ${match.rateLimitPerMinute} requests per minute exceeded` });
  }
  res.setHeader("X-RateLimit-Limit", String(match.rateLimitPerMinute));
  res.setHeader("X-RateLimit-Remaining", String(Math.max(0, match.rateLimitPerMinute - recent)));
  res.on("finish", () => {
    prisma.apiKeyUsage.update({ where: { id: usage.id }, data: { status: res.statusCode } }).catch(() => undefined);
  });
  await prisma.apiCredential.update({ where: { id: match.id }, data: { lastUsedAt: now } });
  req.apiKey = { id: match.id, scopes: match.scopes };
  if (req.method !== "GET") {
    // Recorded as the person who issued the key, with a role that shows a key did it.
    req.erpUser = { userId: match.createdByErpUserId ?? 0, email: "", role: "API_KEY" };
    req.organizationRole = "API_KEY";
    req.capabilities = new Set(match.scopes);
  }
  req.companyId = match.companyId;
  return next();
}

export async function authenticateErpJwt(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, error: "Missing Bearer token" });
  }
  let payload: ErpTokenPayload;
  try {
    const token = header.slice("Bearer ".length);
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] }) as ErpTokenPayload;
    if (!payload.userId) {
      return res.status(401).json({ success: false, error: "Invalid token payload" });
    }
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired token" });
  }
  req.erpUser = payload;
  req.organizationRole = payload.role;
  try {
    const access = await effectiveAccess({
      erpOrganizationId: payload.activeOrganizationId ?? normalizeOrgId(payload.organizationId),
      erpUserId: payload.userId,
      email: payload.email,
      erpRole: payload.role,
    });
    req.capabilities = new Set(access.capabilities);
    req.customRole = access.customRole;
  } catch {
    return res.status(503).json({ success: false, error: "Could not load your access. Please try again." });
  }
  return next();
}

export function requireCapability(capability: AccountingCapability) {
  const check = (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (req.apiKey) {
      if (!req.apiKey.scopes.includes(capability)) {
        return res.status(403).json({ success: false, error: `API key lacks scope: ${capability}` });
      }
      return next();
    }
    if (!can(req, capability)) {
      return res.status(403).json({
        success: false,
        error: `Missing capability: ${capability}`,
      });
    }
    return next();
  };
  return Object.assign(check, { capability });
}

/** Resolve or create Accounting company for ERP activeOrganizationId */
export async function resolveCompany(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.apiKey) return next();
  const orgId = req.erpUser?.activeOrganizationId ?? normalizeOrgId(req.erpUser?.organizationId);
  if (!orgId) {
    return res.status(400).json({
      success: false,
      error: "activeOrganizationId required in ERP JWT",
    });
  }

  const externalId = String(orgId);
  // Use upsert: the overview page fires ~8 requests in parallel on first login,
  // and findUnique-then-create races (P2002 on externalErpOrganizationId).
  // Upsert narrows the race; the P2002 catch covers two simultaneous first-time inserts.
  let company: { id: string };
  try {
    company = await prisma.company.upsert({
      where: { externalErpOrganizationId: externalId },
      update: {},
      create: {
        externalErpOrganizationId: externalId,
        name: `ERP Org ${externalId}`,
        activation: { create: {} },
        sectionStatuses: {
          create: [
            "COMPANY_PROFILE",
            "BUSINESS_ACCOUNTING_INFO",
            "FINANCIAL_YEAR_PERIODS",
            "CURRENCY",
            "ACCOUNTING_POLICIES",
            "LOCALIZATION",
            "DEFAULT_POSTING_ACCOUNTS",
            "INVENTORY_SETTINGS",
            "PARTY_DEFAULTS",
            "BANKING_PAYMENT",
            "TRANSACTION_NUMBERING",
            "APPROVAL_POSTING_CONTROLS",
            "OPENING_BALANCES",
            "REVIEW_ACTIVATION",
          ].map((sectionKey) => ({ sectionKey: sectionKey as never })),
        },
      },
    });
  } catch (e: unknown) {
    if (typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "P2002") {
      const existing = await prisma.company.findUnique({ where: { externalErpOrganizationId: externalId } });
      if (!existing) throw e;
      company = existing;
    } else {
      throw e;
    }
  }

  if (req.header(PRACTICE_HEADER)) {
    // Only ever this organization's own practice books, with the access the person has in the real ones.
    const practice = await prisma.company.findUnique({ where: { externalErpOrganizationId: practiceIdFor(externalId) }, select: { id: true } });
    if (!practice) return res.status(409).json({ success: false, code: "NO_PRACTICE", error: "The practice company isn't open" });
    company = practice;
  }
  req.companyId = company.id;
  return next();
}

function normalizeOrgId(value: number | number[] | undefined): number | undefined {
  if (typeof value === "number") return value;
  if (Array.isArray(value) && value.length) return value[0];
  return undefined;
}

export function getRequestMeta(req: Request) {
  return {
    ipAddress: req.ip,
    userAgent: req.get("user-agent") ?? undefined,
  };
}
