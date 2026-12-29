import { accountingUrl } from "./config";

/** The payment page has no sign-in: the link itself is the permission, for one invoice only. */
export type PaymentState = { id: string; amount: number; phone: string; state: "WAITING" | "PAID" | "FAILED" | "NOT_CONFIRMED" };
export type PayableInvoice = { business: string; invoiceNumber: string; dueDate: string; currency: string; total: number; balance: number; payable: number; minimum: number; invoiceUrl: string; latest: PaymentState | null };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(accountingUrl(`/api/v1/public/pay/${path}`), init);
  } catch {
    throw new Error("There is no connection right now. Check your internet and try again.");
  }
  const body = (await res.json().catch(() => null)) as { data?: T; error?: string } | null;
  if (res.ok && body?.data) return body.data;
  throw new Error(res.status === 429 && !body?.error ? "Too many tries. Wait a minute and try again." : body?.error || "Something went wrong. Please try again shortly.");
}

export const loadInvoice = (token: string) => call<PayableInvoice>(encodeURIComponent(token));
export const loadPayment = (token: string, id: string) => call<PaymentState>(`${encodeURIComponent(token)}/${id}`);
export const startPayment = (token: string, phone: string, amount: number) =>
  call<PaymentState>(encodeURIComponent(token), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone, amount }) });
