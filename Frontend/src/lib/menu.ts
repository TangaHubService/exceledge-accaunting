import type { AccountingCapability } from "@exceledge/accounting-domain-web";
import { Banknote, BookOpen, FolderKanban, Home, Landmark, type LucideIcon, Package, PieChart, Settings, ShoppingCart, Tag } from "lucide-react";
import { isPathActive } from "./router";

/** The menu, as approved in docs/SIDEBAR_MAP.md. Text is English here and translated where it is shown. */
export type MenuTab = { label: string; to: string; needs?: AccountingCapability };
export type MenuEntry = {
  label: string;
  to: string;
  needs: AccountingCapability;
  /** Shown as a strip above the page. The first one is normally the entry itself. */
  tabs?: MenuTab[];
  /** Other addresses that belong to this entry, such as its forms. */
  also?: string[];
  count?: "approvals" | "receipts" | "toMatch";
  /** Left out while purchase orders are off in Expenses settings. */
  purchaseOrders?: true;
  /** Left out while projects are off in Advanced settings. */
  projects?: true;
};
/** What the company turned off, so nothing leads to it. */
export type MenuOptions = { purchaseOrders: boolean; projects: boolean };
const offered = (e: { purchaseOrders?: true; projects?: true }, on: MenuOptions) => (on.purchaseOrders || !e.purchaseOrders) && (on.projects || !e.projects);
export type MenuGroup = { id: string; label: string; icon: LucideIcon; /** Icon tile in All apps. */ color: string; entries: MenuEntry[] };
/** Always in the menu; the others can be pinned, unpinned and reordered. */
export const FIXED_GROUPS = ["home", "reports", "settings"];

export const MENU: MenuGroup[] = [
  {
    id: "home",
    label: "Home",
    icon: Home,
    color: "#2f6fed",
    entries: [
      { label: "Dashboard", to: "/", needs: "setup:view" },
      {
        label: "Tasks and approvals", to: "/approvals", needs: "journal:view", count: "approvals",
        tabs: [
          { label: "Approvals", to: "/approvals" },
          { label: "Failed postings", to: "/exceptions", needs: "exceptions:view" },
          { label: "Emails sent", to: "/emails", needs: "ar:view" },
          { label: "Notifications", to: "/notifications", needs: "setup:view" },
          { label: "My tasks", to: "/approvals?tasks=open", needs: "project:view" },
        ],
      },
    ],
  },
  {
    id: "sales",
    label: "Sales",
    icon: Tag,
    color: "#0f766e",
    entries: [
      { label: "Invoices", to: "/invoices", needs: "ar:view", also: ["/sales/invoice/new"] },
      { label: "Estimates", to: "/sales/estimates", needs: "ar:view", also: ["/sales/estimate/new", "/sales/sales-order/new", "/sales/proposal"] },
      { label: "Sales receipts", to: "/sales/receipts", needs: "ar:view", also: ["/sales/sales-receipt/new"] },
      { label: "Payments received", to: "/sales/payments", needs: "ar:view", also: ["/sales/receive-payment/new"], tabs: [{ label: "Payments received", to: "/sales/payments" }, { label: "Online payments", to: "/sales/online-payments" }] },
      { label: "Credit notes and refunds", to: "/sales/credits", needs: "ar:view", also: ["/sales/credit-note/new", "/sales/refund-receipt/new"] },
      { label: "Recurring invoices", to: "/sales/recurring", needs: "ar:view" },
      {
        label: "Customers", to: "/customers", needs: "ar:view",
        tabs: [
          { label: "Customers", to: "/customers" },
          { label: "Who owes me", to: "/reports/ageing" },
          { label: "Statements", to: "/sales/statement/new" },
        ],
      },
    ],
  },
  {
    id: "purchases",
    label: "Purchases",
    icon: ShoppingCart,
    color: "#b45309",
    entries: [
      { label: "Bills", to: "/bills", needs: "ap:view", also: ["/expenses/bill/new"] },
      {
        label: "Expenses", to: "/expenses", needs: "expense:view", also: ["/expenses/cheque/new"],
        tabs: [
          { label: "Overview", to: "/expenses" },
          { label: "All expenses", to: "/expenses/list" },
          { label: "Recurring", to: "/expenses/recurring" },
          { label: "Categories", to: "/expenses/categories" },
          { label: "Report", to: "/expenses/report" },
        ],
      },
      { label: "Receipt inbox", to: "/expenses/receipts", needs: "expense:view", count: "receipts", tabs: [{ label: "Receipt inbox", to: "/expenses/receipts" }, { label: "All files", to: "/attachments", needs: "bank:view" }] },
      {
        label: "Purchase orders", to: "/purchases/orders", needs: "ap:view", purchaseOrders: true, also: ["/expenses/purchase-order/new", "/expenses/item-receipt/new"],
        tabs: [{ label: "Purchase orders", to: "/purchases/orders" }, { label: "Goods received", to: "/purchases/received" }],
      },
      { label: "Bill payments", to: "/supplier-payments", needs: "ap:view", also: ["/expenses/pay-bills"] },
      { label: "Supplier credits", to: "/purchases/credits", needs: "ap:view", also: ["/expenses/supplier-credit/new"] },
      { label: "Suppliers", to: "/suppliers", needs: "ap:view", tabs: [{ label: "Suppliers", to: "/suppliers" }, { label: "Who I owe", to: "/reports/payables-ageing" }] },
    ],
  },
  {
    id: "banking",
    label: "Banking",
    icon: Landmark,
    color: "#1d4ed8",
    entries: [
      {
        label: "Accounts", to: "/banking", needs: "bank:view", also: ["/banking/accounts", "/banking/transfer/new", "/banking/pay-down-credit-card/new", "/expenses/credit-card-credit/new"],
        tabs: [{ label: "Accounts", to: "/banking" }, { label: "All movements", to: "/banking/transactions" }, { label: "Cash position", to: "/reports/cash-position" }],
      },
      { label: "Import statement", to: "/banking/import", needs: "bank:manage" },
      { label: "Match transactions", to: "/banking/match", needs: "bank:view", count: "toMatch" },
      { label: "Bank rules", to: "/banking/rules", needs: "bank:view" },
      { label: "Deposits", to: "/banking/deposits", needs: "bank:view", also: ["/banking/deposit/new"] },
      { label: "Reconcile", to: "/banking/reconciliation", needs: "bank:view" },
    ],
  },
  {
    id: "stock",
    label: "Products and stock",
    icon: Package,
    color: "#4338ca",
    entries: [
      { label: "Products and services", to: "/products-services", needs: "inventory:view" },
      { label: "Stock adjustments", to: "/inventory/adjustments", needs: "inventory:view", also: ["/inventory/adjustment/new"] },
      {
        label: "Stock value", to: "/inventory", needs: "inventory:view",
        tabs: [
          { label: "Stock value", to: "/inventory" },
          { label: "Movements", to: "/inventory/movements" },
          { label: "Check against accounts", to: "/inventory/reconciliation" },
          { label: "Valuation", to: "/reports/inventory-valuation" },
          { label: "Cost of sales", to: "/reports/cost-of-sales" },
          { label: "Slow-moving", to: "/reports/slow-moving" },
        ],
      },
      { label: "Low stock", to: "/products-services/low-stock", needs: "inventory:view" },
    ],
  },
  {
    id: "projects",
    label: "Projects and time",
    icon: FolderKanban,
    color: "#0e7490",
    entries: [
      { label: "Projects", to: "/projects", needs: "project:view", projects: true },
      { label: "Time entries", to: "/time", needs: "team:view", tabs: [{ label: "Time entries", to: "/time" }, { label: "Weekly timesheet", to: "/time/weekly" }, { label: "People", to: "/employees" }] },
      { label: "Unbilled time and costs", to: "/projects/unbilled", needs: "ar:view", also: ["/sales/delayed-charge/new", "/sales/delayed-credit/new"] },
    ],
  },
  {
    id: "accounting",
    label: "Accounting",
    icon: BookOpen,
    color: "#2563eb",
    entries: [
      { label: "Chart of accounts", to: "/accounting/chart-of-accounts", needs: "coa:view", tabs: [{ label: "Chart of accounts", to: "/accounting/chart-of-accounts" }, { label: "General ledger", to: "/ledger", needs: "gl:view" }] },
      { label: "Journals", to: "/journals", needs: "journal:view", also: ["/accounting/journal-entry/new"], tabs: [{ label: "Journals", to: "/journals" }, { label: "Import journals", to: "/journal-import", needs: "journal:create" }] },
      {
        label: "Recurring entries", to: "/accounting/recurring-transactions", needs: "journal:view",
        tabs: [{ label: "Recurring entries", to: "/accounting/recurring-transactions" }, { label: "Income spread over months", to: "/accounting/revenue-recognition" }, { label: "Prepaid costs", to: "/accounting/prepaid-expenses" }],
      },
      {
        label: "Fixed assets", to: "/fixed-assets", needs: "fa:view",
        tabs: [{ label: "Overview", to: "/fixed-assets" }, { label: "Asset register", to: "/fixed-assets/register" }, { label: "Depreciation", to: "/fixed-assets/depreciation" }, { label: "Categories", to: "/fixed-assets/categories" }],
      },
      { label: "Budgets", to: "/budgets", needs: "budget:view", tabs: [{ label: "Budgets", to: "/budgets" }, { label: "Forecasts", to: "/reports/forecasts", needs: "report:view" }] },
      { label: "Period close", to: "/close", needs: "close:view" },
    ],
  },
  {
    id: "taxes",
    label: "Taxes",
    icon: Banknote,
    color: "#be123c",
    entries: [
      {
        label: "VAT return", to: "/tax/vat", needs: "tax:view",
        tabs: [
          { label: "VAT return", to: "/tax/vat" },
          { label: "Overview", to: "/tax" },
          { label: "Tax ledger", to: "/tax/ledger" },
          { label: "Payments", to: "/tax/payments" },
          { label: "Filings", to: "/tax/filings" },
          { label: "Check against accounts", to: "/tax/reconciliation" },
          { label: "RRA receipts", to: "/tax/fiscal" },
          { label: "Tax settings", to: "/tax/settings" },
        ],
      },
      { label: "Withholding tax", to: "/reports/withholding-tax", needs: "ap:view" },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    icon: PieChart,
    color: "#7c3aed",
    entries: [
      {
        label: "All reports", to: "/reports/standard", needs: "report:view",
        also: ["/reports/view", "/reports/statements", "/reports/trial-balance", "/reports/purchases-by-supplier"],
        tabs: [
          { label: "All reports", to: "/reports/standard" },
          { label: "Key figures", to: "/reports/kpis" },
          { label: "Dashboards", to: "/reports/dashboards" },
          { label: "Trends", to: "/reports/performance" },
          { label: "Cash flow", to: "/reports/cash-flow" },
          { label: "Cash planner", to: "/reports/cash-flow-planner" },
          { label: "Classes and locations", to: "/dimensions" },
          { label: "Spreadsheets", to: "/reports/spreadsheet-sync" },
        ],
      },
      { label: "Favourites", to: "/reports/favourites", needs: "report:view" },
      { label: "Custom reports", to: "/reports/custom", needs: "report:view", tabs: [{ label: "Custom reports", to: "/reports/custom" }, { label: "Report packs", to: "/reports/management" }] },
      { label: "Scheduled reports", to: "/reports/scheduled", needs: "report:view" },
      { label: "Assistant", to: "/assistant", needs: "report:view" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: Settings,
    color: "#475467",
    entries: [
      {
        label: "Company", to: "/settings/company", needs: "setup:view",
        tabs: [{ label: "Company", to: "/settings/company" }, { label: "Accounting setup", to: "/setup" }, { label: "Branches", to: "/branches" }, { label: "Currencies", to: "/currencies", needs: "report:view" }, { label: "Usage", to: "/settings/usage" }],
      },
      { label: "Users and roles", to: "/users", needs: "setup:view" },
      { label: "Sales", to: "/settings/sales", needs: "setup:view", tabs: [{ label: "Sales", to: "/settings/sales" }, { label: "Invoice design", to: "/settings/form-styles" }, { label: "Online payments", to: "/settings/online-payments" }] },
      { label: "Expenses", to: "/settings/expenses", needs: "setup:view" },
      { label: "Time", to: "/settings/time", needs: "setup:view" },
      {
        label: "Advanced", to: "/settings/advanced", needs: "setup:view",
        tabs: [
          { label: "Advanced", to: "/settings/advanced" },
          { label: "Custom fields", to: "/settings/custom-fields" },
          { label: "Report settings", to: "/settings/reports" },
          { label: "AI helpers", to: "/settings/ai" },
          { label: "Practice company", to: "/settings/practice" },
          { label: "Automatic actions", to: "/workflows", needs: "platform:manage" },
          { label: "Backup", to: "/backup-restore", needs: "platform:manage" },
        ],
      },
      { label: "Import data", to: "/import-data", needs: "setup:view", tabs: [{ label: "Import", to: "/import-data" }, { label: "Export", to: "/export-data" }] },
      { label: "Integrations", to: "/platform", needs: "platform:view", tabs: [{ label: "Integrations", to: "/platform" }] },
      { label: "Audit log", to: "/audit", needs: "audit:view", tabs: [{ label: "Audit log", to: "/audit" }, { label: "Controls", to: "/controls", needs: "control:view" }, { label: "Unusual entries", to: "/assurance", needs: "platform:view" }] },
    ],
  },
];

type Can = (capability: AccountingCapability) => boolean;

/** Only what this person may open; a group with nothing left is dropped. */
export function visibleMenu(can: Can, options: MenuOptions): MenuGroup[] {
  return MENU.map((g) => ({ ...g, entries: g.entries.filter((e) => can(e.needs) && offered(e, options)) })).filter((g) => g.entries.length);
}

export const visibleTabs = (entry: MenuEntry, can: Can) => (entry.tabs ?? []).filter((x) => can(x.needs ?? entry.needs));

/** The entry a page belongs to: the most exact address wins, so /expenses/receipts is not "Expenses". */
export function placeOf(path: string) {
  let best: { group: MenuGroup; entry: MenuEntry; tab?: MenuTab; length: number } | undefined;
  const consider = (group: MenuGroup, entry: MenuEntry, to: string, tab?: MenuTab) => {
    const base = to.split("?")[0]!;
    if (to.includes("?") || !isPathActive(path, base)) return;
    if (!best || base.length > best.length || (base.length === best.length && tab && !best.tab)) best = { group, entry, tab, length: base.length };
  };
  for (const group of MENU)
    for (const entry of group.entries) {
      consider(group, entry, entry.to);
      for (const to of entry.also ?? []) consider(group, entry, to);
      for (const tab of entry.tabs ?? []) consider(group, entry, tab.to, tab);
    }
  return best;
}

/** Full-page forms have their own header and no tab strip. */
export const isForm = (path: string) => /\/(new|edit|pay-bills)$/.test(path) || path === "/sales/proposal";

export type NewItem = { label: string; to: string; needs: AccountingCapability; purchaseOrders?: true; projects?: true };
export const newItemOffered = (i: NewItem, can: Can, options: MenuOptions) => can(i.needs) && offered(i, options);
export const NEW_MAIN: NewItem[] = [
  { label: "Invoice", to: "/sales/invoice/new", needs: "ar:manage" },
  { label: "Expense", to: "/expenses/list?new=1", needs: "expense:manage" },
  { label: "Bill", to: "/expenses/bill/new", needs: "ap:manage" },
  { label: "Payment received", to: "/sales/receive-payment/new", needs: "ar:manage" },
  { label: "Customer", to: "/customers?new=1", needs: "ar:manage" },
];
export const NEW_MORE: Array<{ title: string; items: NewItem[] }> = [
  {
    title: "Sales",
    items: [
      { label: "Estimate", to: "/sales/estimate/new", needs: "ar:manage" },
      { label: "Sales order", to: "/sales/sales-order/new", needs: "ar:manage" },
      { label: "Proposal", to: "/sales/proposal", needs: "ar:manage" },
      { label: "Sales receipt", to: "/sales/sales-receipt/new", needs: "ar:manage" },
      { label: "Credit note", to: "/sales/credit-note/new", needs: "ar:manage" },
      { label: "Refund", to: "/sales/refund-receipt/new", needs: "ar:manage" },
      { label: "Delayed charge", to: "/sales/delayed-charge/new", needs: "ar:manage" },
      { label: "Delayed credit", to: "/sales/delayed-credit/new", needs: "ar:manage" },
      { label: "Customer statement", to: "/sales/statement/new", needs: "ar:view" },
    ],
  },
  {
    title: "Purchases",
    items: [
      { label: "Pay bills", to: "/expenses/pay-bills", needs: "ap:manage" },
      { label: "Purchase order", to: "/expenses/purchase-order/new", needs: "ap:manage", purchaseOrders: true },
      { label: "Goods received", to: "/expenses/item-receipt/new", needs: "ap:manage", purchaseOrders: true },
      { label: "Supplier credit", to: "/expenses/supplier-credit/new", needs: "ap:manage" },
      { label: "Cheque", to: "/expenses/cheque/new", needs: "bank:manage" },
      { label: "Supplier", to: "/suppliers?new=1", needs: "ap:manage" },
    ],
  },
  {
    title: "Banking",
    items: [
      { label: "Bank deposit", to: "/banking/deposit/new", needs: "bank:manage" },
      { label: "Transfer", to: "/banking/transfer/new", needs: "bank:manage" },
      { label: "Pay credit card", to: "/banking/pay-down-credit-card/new", needs: "bank:manage" },
      { label: "Credit card credit", to: "/expenses/credit-card-credit/new", needs: "bank:manage" },
    ],
  },
  {
    title: "Other",
    items: [
      { label: "Journal entry", to: "/accounting/journal-entry/new", needs: "journal:create" },
      { label: "Product or service", to: "/products-services?new=1", needs: "inventory:manage" },
      { label: "Stock adjustment", to: "/inventory/adjustment/new", needs: "inventory:manage" },
      { label: "Project", to: "/projects/new", needs: "project:manage", projects: true },
      { label: "Time entry", to: "/time/single", needs: "team:view" },
      { label: "Person", to: "/employees?new=1", needs: "team:manage" },
      { label: "Task", to: "?task=new", needs: "project:manage" },
    ],
  },
];

/** Every page a person can open by name, for the search box. */
export function menuPages(can: Can, options: MenuOptions) {
  const pages: Array<{ label: string; group: string; to: string }> = [];
  for (const g of visibleMenu(can, options))
    for (const e of g.entries) {
      pages.push({ label: e.label, group: g.label, to: e.to });
      for (const x of visibleTabs(e, can)) if (x.to !== e.to) pages.push({ label: x.label, group: `${g.label} · ${e.label}`, to: x.to });
    }
  return pages;
}
