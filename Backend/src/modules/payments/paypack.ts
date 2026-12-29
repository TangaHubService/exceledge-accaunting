/**
 * Paypack, the mobile money provider (MTN and Airtel). Endpoints and phone rules follow Paypack's own client library;
 * the notification signature follows the ERP's working integration.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env";

export type Keys = { clientId: string; clientSecret: string };
export type Outcome = { reference: string; status: "successful" | "failed" | "pending"; amount: number; fee: number | null; phone: string };

export const MINIMUM_RWF = 100;
const TIMEOUT_MS = 20_000;

/** `refused` means the provider answered no, so no money can move; otherwise what happened is unknown. */
export class PaypackError extends Error {
  constructor(message: string, readonly refused: boolean, readonly badKeys = false) {
    super(message);
  }
}

async function call<T>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${env.paypackUrl}/${path}`, {
      method: init.method ?? "GET",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new PaypackError("The mobile money service didn't answer", false);
  }
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !data) {
    const refused = res.status >= 400 && res.status < 500;
    throw new PaypackError(refused && data?.message ? `The mobile money service refused: ${String(data.message).slice(0, 200)}` : "The mobile money service couldn't do that right now", refused, res.status === 401 || res.status === 403);
  }
  return data;
}

async function signIn(keys: Keys) {
  const token = await call<{ access?: string }>("auth/agents/authorize", { method: "POST", body: { client_id: keys.clientId, client_secret: keys.clientSecret } });
  if (!token.access) throw new PaypackError("The mobile money service didn't accept the keys", true, true);
  return { Authorization: `Bearer ${token.access}` };
}

/** Throws unless the keys work. */
export const checkKeys = async (keys: Keys) => void (await signIn(keys));

/** Asks the customer's phone to approve a payment and returns the provider's reference for it. */
export async function requestPayment(keys: Keys, input: { amount: number; phone: string }) {
  let auth: { Authorization: string };
  try {
    auth = await signIn(keys);
  } catch (e) {
    // Nothing was asked of the phone yet, so this is safe to call a refusal.
    throw new PaypackError((e as Error).message, true, (e as PaypackError).badKeys);
  }
  const made = await call<{ ref?: string }>("transactions/cashin", {
    method: "POST",
    body: { amount: input.amount, number: input.phone },
    headers: { ...auth, "X-Webhook-Mode": env.nodeEnv === "production" ? "production" : "development" },
  });
  if (!made.ref) throw new PaypackError("The mobile money service gave no reference", false);
  return made.ref;
}

type Raw = { ref?: unknown; status?: unknown; amount?: unknown; fee?: unknown; client?: unknown; kind?: unknown };

/** Reads one transaction as the provider describes it; null when it isn't a payment in. */
export function readOutcome(raw: unknown): Outcome | null {
  const d = (raw ?? {}) as Raw;
  if (typeof d.ref !== "string" || !d.ref) return null;
  if (typeof d.kind === "string" && d.kind.toUpperCase() !== "CASHIN") return null;
  const word = String(d.status ?? "").toLowerCase();
  const amount = Number(d.amount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const fee = Number(d.fee);
  return { reference: d.ref.slice(0, 200), status: /^successful{1,2}$/.test(word) ? "successful" : word === "failed" ? "failed" : "pending", amount, fee: d.fee != null && Number.isFinite(fee) ? fee : null, phone: String(d.client ?? "").slice(0, 20) };
}

/** What the provider says about a payment now, for when its notification never arrives. */
export async function lookUp(keys: Keys, reference: string): Promise<Outcome | null> {
  const found = await call<{ transactions?: Array<{ data?: unknown }> }>(`events/transactions?ref=${encodeURIComponent(reference)}&offset=0&limit=20`, { headers: await signIn(keys) });
  const all = (found.transactions ?? []).map((t) => readOutcome(t.data ?? t)).filter((o): o is Outcome => o?.reference === reference);
  return all.find((o) => o.status !== "pending") ?? all[0] ?? null;
}

export function signatureValid(secret: string, body: Buffer, signature: string | undefined) {
  if (!signature) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(body).digest("base64"));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}
