import type { Tone } from "../components/ui";
import { isoDay } from "./format";
import type { Paged } from "./pagination";

export type ListRow = { id: string; kind: string; number: string; date: string; due: string | null; partyId: string | null; party: string; memo: string; status: string; currency: string; amount: number; open: number };
export type ListPageData = Paged<ListRow> & {
  totals: { currency: string; amount: number; open: number };
  tabs: Array<{ key: string; label: string; count: number }>;
  kinds: Record<string, string>;
  columns: { party: string; open: string | null; due: string | null };
};
export type SearchResult = {
  customers: Array<{ id: string; name: string; code: string }>;
  suppliers: Array<{ id: string; name: string; code: string }>;
  items: Array<{ id: string; name: string; sku: string | null }>;
  documents: Array<ListRow & { list: string }>;
};

const PAGES: Record<string, string> = {
  invoices: "/invoices",
  estimates: "/sales/estimates",
  "sales-receipts": "/sales/receipts",
  "payments-received": "/sales/payments",
  "customer-credits": "/sales/credits",
  bills: "/bills",
  "bill-payments": "/supplier-payments",
  "purchase-orders": "/purchases/orders",
  "goods-received": "/purchases/received",
  "supplier-credits": "/purchases/credits",
  expenses: "/expenses/list",
  journals: "/journals",
  "stock-adjustments": "/inventory/adjustments",
};
/** `?view=<kind>:<id>` opens the record beside its list, so the link can be shared. */
export function documentPath(list: string, row: { kind: string; id: string; date: string }) {
  const page = PAGES[list] ?? "/";
  if (list === "journals") return `${page}?id=${row.id}`;
  if (list === "invoices") return `${page}?show=all&view=${row.id}`;
  // Expenses have no panel of their own yet: open the list on that day.
  if (list === "expenses") return `${page}?day=${isoDay(new Date(row.date))}`;
  return `${page}?tab=all&view=${row.kind}:${row.id}`;
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "Waiting", tone: "warning" },
  PENDING_APPROVAL: { label: "Waiting for approval", tone: "warning" },
  ACCEPTED: { label: "Accepted", tone: "positive" },
  DECLINED: { label: "Declined", tone: "negative" },
  REJECTED: { label: "Rejected", tone: "negative" },
  OPEN: { label: "Open", tone: "info" },
  PARTIALLY_RECEIVED: { label: "Partly received", tone: "info" },
  RECEIVED: { label: "Received", tone: "positive" },
  BILLED: { label: "Billed", tone: "neutral" },
  CLOSED: { label: "Closed", tone: "neutral" },
  VOID: { label: "Cancelled", tone: "neutral" },
  POSTED: { label: "Posted", tone: "positive" },
  REVERSED: { label: "Reversed", tone: "negative" },
  UNBILLED: { label: "Not yet billed", tone: "warning" },
  TO_MATCH: { label: "To match", tone: "warning" },
};
export function statusOf(list: string, r: ListRow): { label: string; tone: Tone } {
  if (r.status === "CONVERTED") return { label: list === "purchase-orders" ? "Billed" : "Invoiced", tone: "neutral" };
  if (r.status === "POSTED") {
    if (list === "sales-receipts") return { label: "Paid", tone: "positive" };
    if (["payments-received", "customer-credits", "supplier-credits"].includes(list) && r.kind !== "REFUND" && r.kind !== "WRITE_OFF") return r.open > 0 ? { label: r.open < r.amount ? "Partly used" : "Not yet used", tone: "warning" } : { label: "Used", tone: "positive" };
  }
  return STATUS[r.status] ?? { label: r.status, tone: "neutral" };
}
