import { accountingUrl, erpLinks } from "./config";

/** Accounts live in the ERP. These calls create one, confirm its email and give it a business. */
type Body = { error?: string; message?: string; code?: string; accessToken?: string; token?: string; refreshToken?: string; user?: { requirePasswordChange?: boolean } };

export class AccountError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message);
  }
}

async function call(url: string, body: object, token?: string): Promise<Body> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  } catch {
    throw new AccountError("Can't reach Excel Edge right now. Check your connection and try again.", "UNREACHABLE");
  }
  const data = ((await res.json().catch(() => ({}))) ?? {}) as Body;
  if (res.ok) return data;
  throw new AccountError(res.status >= 500 ? "Excel Edge couldn't do that right now. Please try again shortly." : data.message || data.error || "That didn't work. Please try again.", data.code, res.status);
}

export function hasOrganization(token: string) {
  try {
    const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { activeOrganizationId?: number };
    return Boolean(claims.activeOrganizationId);
  } catch {
    return false;
  }
}

export const createAccount = (v: { name: string; email: string; phone?: string; password: string }) => call(erpLinks.signUp, v);
export const confirmCode = (code: string) => call(erpLinks.verifyAccount, { code });
export const resendCode = (email: string) => call(erpLinks.resendCode, { email });

export async function signInToErp(email: string, password: string) {
  const body = await call(erpLinks.login, { email, password });
  const token = body.accessToken || body.token;
  if (!token) throw new AccountError("Excel Edge did not return a session. Please try again.");
  return { token, refreshToken: body.refreshToken };
}

export type NewBusiness = { name: string; businessType: string; address: string; phone?: string; email: string };

/**
 * Creates the business and opens its books. Safe to repeat after a failure: signing in first shows whether the business
 * was already created, so trying again never makes a second one.
 */
export async function createBusiness(login: { email: string; password: string }, business: NewBusiness) {
  let session = await signInToErp(login.email, login.password);
  if (!hasOrganization(session.token)) {
    await call(erpLinks.organizations, business, session.token);
    session = await signInToErp(login.email, login.password);
    if (!hasOrganization(session.token)) throw new AccountError("Your business was created, but Excel Edge hasn't opened it yet. Try again in a moment.");
  }
  const res = await fetch(accountingUrl("/api/v1/setup/start"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ registeredName: business.name, businessEmail: business.email, telephone: business.phone || undefined, registeredAddress: business.address }),
  }).catch(() => null);
  if (!res?.ok) throw new AccountError("Your business was created, but its books couldn't be opened. Try again.");
  return session;
}
