import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env";

const sign = (invoiceId: string) => createHmac("sha256", env.jwtSecret).update(`invoice-link:${invoiceId}`).digest("base64url").slice(0, 32);

/** A link the customer can open without signing in; it only ever shows that one invoice. */
export function invoiceLinkToken(invoiceId: string) {
  return `${Buffer.from(invoiceId).toString("base64url")}.${sign(invoiceId)}`;
}

export function invoiceLink(invoiceId: string) {
  return `${env.webAppUrl}/api/v1/public/invoices/${invoiceLinkToken(invoiceId)}.pdf`;
}

/** The invoice a link token names, or null when the token was altered. */
export function invoiceFromToken(token: string) {
  const [id64, mac] = token.split(".");
  if (!id64 || !mac) return null;
  const invoiceId = Buffer.from(id64, "base64url").toString();
  const want = Buffer.from(sign(invoiceId));
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got) ? invoiceId : null;
}
