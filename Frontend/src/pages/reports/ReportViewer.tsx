import { Download, Printer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmailRegularly } from "../../components/ExportButtons";
import { OpenLink } from "../../components/OpenLink";
import { useFeedback } from "../../components/feedback";
import { Modal } from "../../components/reports/kit";
import { EmptyState, ErrorState, PageHeader, SkeletonRows } from "../../components/ui";
import { useCompany } from "../../lib/company";
import { amount, date, dateTime, humanize, isoDay } from "../../lib/format";
import type { Prefs } from "../../lib/preferences";
import { lookClass, lookFigure, useReportLook } from "../../lib/report-look";
import { type CustomReport, downloadCsv, monthLong, type MonthFigures, reportNameFor, useMonthlyFigures, useYearMonths } from "../../lib/reports";
import { Link, useLocation } from "../../lib/router";
import { useResource, useSession } from "../../lib/session";
import { newId, readLocal, saveLocal, TERMS } from "../../lib/txn";
import type { Account, Supplier } from "../../lib/types";
import { accountMeta, BALANCE_SHEET, naturalBalance } from "../Accounts";

type Row = Record<string, unknown>;
type Col = { key: string; label: string; kind?: "money" | "date" | "text" };
type Built = {
  /** What a row leads to: a document, or a page such as the customer or the account. */
  open?: (r: Row) => string | undefined;
  columns: Col[]; rows: Row[]; dateKey?: string; total?: boolean };

const CUSTOMERS = "/api/v1/ar/customers";
const SUPPLIERS = "/api/v1/ap/suppliers";

const toCustomer = (r: Row) => (r.customerId || r.id ? `/customers/${r.customerId ?? r.id}` : undefined);

/** Pulls rows out of the list shapes the API returns, for the type-driven custom reports. */
const anyRows = (d: unknown): Row[] => (Array.isArray(d) ? (d as Row[]) : (((d as { rows?: Row[]; items?: Row[] })?.rows ?? (d as { items?: Row[] })?.items ?? []) as Row[]));

const accountListCols: Col[] = [
  { key: "code", label: "No." },
  { key: "account", label: "Account" },
  { key: "type", label: "Type" },
  { key: "detailType", label: "Detail type" },
  { key: "description", label: "Description" },
  { key: "balance", label: "Balance", kind: "money" },
];

function accountListRows(accounts: Account[]): Row[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const fullName = (a: Account) => {
    const parts = [a.name];
    for (let p = a.parentId ? byId.get(a.parentId) : undefined, i = 0; p && i < 20; p = p.parentId ? byId.get(p.parentId) : undefined, i++) parts.unshift(p.name);
    return parts.join(":");
  };
  return accounts
    .map((a) => {
      const meta = accountMeta(a);
      return {
        id: a.id,
        code: a.code,
        account: fullName(a),
        type: meta.accountType,
        detailType: meta.detailType === "—" ? "" : meta.detailType,
        description: a.description ?? "",
        balance: BALANCE_SHEET.has(a.type) ? naturalBalance(a) : "",
      };
    })
    .sort((x, y) => x.code.localeCompare(y.code, undefined, { numeric: true }));
}

type Source = { title?: string; path: string; build: (data: unknown) => Built };

const SOURCES: Record<string, Source> = {
  "customer-contact-list": {
    path: CUSTOMERS,
    build: (d) => ({
      columns: [{ key: "name", label: "Customer" }, { key: "telephone", label: "Phone" }, { key: "email", label: "Email" }, { key: "physicalAddress", label: "Address" }],
      open: toCustomer,
      rows: d as unknown as Row[],
    }),
  },
  "vendor-phone-list": {
    path: SUPPLIERS,
    build: (d) => ({
      columns: [{ key: "name", label: "Vendor" }, { key: "contactPerson", label: "Contact" }, { key: "telephone", label: "Phone" }, { key: "email", label: "Email" }],
      open: (r) => `/suppliers/${r.id}`,
      rows: d as Supplier[] as unknown as Row[],
    }),
  },
  "inventory-status": {
    path: "/api/v1/inventory/valuation",
    build: (d) => ({
      columns: [{ key: "name", label: "Item" }, { key: "sku", label: "SKU" }, { key: "location", label: "Location" }, { key: "quantity", label: "On hand" }, { key: "value", label: "Value", kind: "money" }],
      rows: anyRows((d as { lines: Row[] }).lines),
    }),
  },
  // QuickBooks Account List: active accounts as "Parent:Child", with balances on balance sheet accounts only.
  "account-list": { title: "Account List", path: "/api/v1/coa?isActive=true", build: (d) => ({ open: (r) => `/ledger?account=${r.id}`, columns: accountListCols, rows: accountListRows(d as Account[]) }) },
};

function Table({ built, title, look }: { built: Built; title: string; look: Prefs }) {
  const { currency } = useCompany();
  const cell = (c: Col, r: Row) => {
    const v = r[c.key];
    if (c.kind === "money" || v === null || v === undefined || v === "") return lookFigure(look, v);
    if (c.kind === "date") return date(String(v));
    return String(v);
  };
  const linkKey = (built.columns.find((c) => /number$|^number$|^invoice$|^account$|^name$/i.test(c.key)) ?? built.columns[0])?.key;
  if (!built.rows.length) return <EmptyState title="Nothing to show for this report" body="Try a wider date range, or post some transactions first." />;
  return (
    <div className="rp-table-wrap">
      <table className={`rp-table rp-table-report ${lookClass(look)}`} aria-label={title}>
        <thead>
          <tr>
            {built.columns.map((c) => (
              <th key={c.key} className={c.kind === "money" ? "num" : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {built.rows.map((r, i) => (
            <tr key={i}>
              {built.columns.map((c) => {
                // The number leads to its document; a report without one uses its first column.
                const to = c.key === linkKey ? built.open?.(r) : undefined;
                return (
                  <td key={c.key} className={c.kind === "money" ? "num" : undefined}>
                    {to ? <OpenLink to={to}>{cell(c, r)}</OpenLink> : cell(c, r)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        {built.total && (
          <tfoot>
            <tr>
              {built.columns.map((c, i) => (
                <td key={c.key} className={c.kind === "money" ? "num" : undefined}>
                  {i === 0 ? `Total (${currency})` : c.kind === "money" ? lookFigure(look, built.rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0)) : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

const SEGMENTS: Array<{ label: string; pick: (m: MonthFigures) => number; strong?: boolean }> = [
  { label: "Income", pick: (m) => m.revenue },
  { label: "Cost of sales", pick: (m) => m.costOfSales },
  { label: "Gross profit", pick: (m) => m.grossProfit, strong: true },
  { label: "Expenses", pick: (m) => m.expenses },
  { label: "Net profit", pick: (m) => m.profit, strong: true },
];

function pnlBuilt(rows: MonthFigures[], mode: "month" | "quarter" | "percent"): { built: Built; strong: string[] } {
  if (mode === "percent") {
    const income = rows.reduce((s, m) => s + m.revenue, 0);
    return {
      strong: ["Gross profit", "Net profit"],
      built: {
        columns: [{ key: "line", label: "Line" }, { key: "total", label: "Total", kind: "money" }, { key: "pct", label: "% of income" }],
        rows: SEGMENTS.map((s) => {
          const total = rows.reduce((a, m) => a + s.pick(m), 0);
          return { line: s.label, total, pct: income ? `${amount((total / income) * 100, 1)}%` : "—" };
        }),
      },
    };
  }
  const groups = mode === "month"
    ? rows.map((m) => ({ key: m.month, label: monthLong(m.month), months: [m] }))
    : [0, 1, 2, 3]
        .map((q) => ({ key: `q${q}`, label: `Q${q + 1}`, months: rows.filter((m) => Math.floor((Number(m.month.slice(5, 7)) - 1) / 3) === q) }))
        .filter((g) => g.months.length);
  return {
    strong: ["Gross profit", "Net profit"],
    built: {
      columns: [{ key: "line", label: "Line" }, ...groups.map((g) => ({ key: g.key, label: g.label, kind: "money" as const })), { key: "total", label: "Total", kind: "money" as const }],
      rows: SEGMENTS.map((s) => ({
        line: s.label,
        ...Object.fromEntries(groups.map((g) => [g.key, g.months.reduce((a, m) => a + s.pick(m), 0)])),
        total: rows.reduce((a, m) => a + s.pick(m), 0),
      })),
    },
  };
}

/** Built by the server, with their own columns and dates. */
const DETAIL = new Set([
  "invoice-list", "open-invoices", "invoices-and-received-payments", "collections-report", "customer-balance-detail", "customer-balance-summary", "income-by-customer-summary", "profit-and-loss-by-customer", "purchase-list", "transaction-list-by-vendor", "expense-list", "journal-entries", "banking-transactions",
  "estimates-by-customer", "open-purchase-order-list", "open-purchase-order-detail", "sales-by-product-service-detail", "sales-by-product-service-summary", "sales-by-customer-type-detail",
  "profit-and-loss-by-class", "profit-and-loss-by-location", "profit-and-loss-by-project",
  "product-item-profitability-by-customer", "project-profitability-summary", "time-activities-by-employee-detail", "recent-edited-time-activities", "time-summary-by-pay-type", "unbilled-time", "billed-time", "time-by-customer", "customer-profitability", "unbilled-charges", "statement-list",
]);
const CASH_BASIS = "profit-and-loss-cash-basis";
type DetailData = { columns: Array<{ key: string; label: string; kind?: "money" | "date" | "number" }>; rows: Row[]; totals: string[]; notes: string[] };
type CashData = Record<"income" | "costOfSales" | "expenses", Array<{ code: string; name: string; amount: number }>> & { totals: Record<"income" | "costOfSales" | "expenses" | "profit", number>; notes: string[] };

function detailBuilt(data: DetailData, range: string, customer: string | null): Built {
  // ?customer=<name> (from a customer's profile) narrows the report to that customer.
  const d = customer ? { ...data, rows: data.rows.filter((r) => (r.customer ?? customer) === customer) } : data;
  // A total is shown only for columns in one currency, named in the first column that isn't a date.
  const totalKey = (d.columns.find((c) => !c.kind) ?? d.columns[0]).key;
  const totalled = d.totals.length && d.rows.length ? [Object.fromEntries(d.columns.map((c) => [c.key, c.key === totalKey ? "Total" : d.totals.includes(c.key) ? d.rows.reduce((s, r) => s + (Number(r[c.key]) || 0), 0) : ""]))] : [];
  return { columns: d.columns.map((c) => ({ ...c, kind: c.kind === "number" ? "text" : c.kind })), rows: [...d.rows, ...totalled], open: (r) => (r.open ? String(r.open) : r.accountId ? `/ledger?account=${r.accountId}${range}` : undefined) };
}

function cashBuilt(d: CashData): Built {
  const part = (title: string, rows: CashData["income"], total: number): Row[] => [...rows.map((r) => ({ section: title, code: r.code, name: r.name, amount: r.amount })), { section: `Total ${title.toLowerCase()}`, code: "", name: "", amount: total }];
  return {
    columns: [{ key: "section", label: "Section" }, { key: "code", label: "No." }, { key: "name", label: "Account" }, { key: "amount", label: "Amount", kind: "money" }],
    rows: [...part("Income", d.income, d.totals.income), ...part("Cost of sales", d.costOfSales, d.totals.costOfSales), ...part("Expenses", d.expenses, d.totals.expenses), { section: "Net profit", code: "", name: "", amount: d.totals.profit }],
  };
}

const PNL_MODES: Record<string, "month" | "quarter" | "percent"> = {
  "profit-and-loss-by-month": "month",
  "quarterly-profit-and-loss-summary": "quarter",
  "profit-and-loss-as-percent-of-total-income": "percent",
};

const TERMS_BUILT: Built = { columns: [{ key: "label", label: "Term" }, { key: "days", label: "Days" }], rows: TERMS.map((t) => ({ label: t.label, days: String(t.days) })) };

function toCsv(title: string, built: Built) {
  const rows = built.rows.map((r) => built.columns.map((c) => r[c.key] as string | number | null | undefined));
  downloadCsv(`${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.csv`, [built.columns.map((c) => c.label), ...rows]);
}

export function ReportViewer({ slug }: { slug: string }) {
  const { query } = useLocation();
  const customerFilter = query.get("customer");
  const { email } = useSession();
  const { toast } = useFeedback();
  const { name: company, currency } = useCompany();
  const { look } = useReportLook();

  const saved = useMemo(() => (query.get("saved") ? readLocal<CustomReport>("custom-reports").find((r) => r.id === query.get("saved")) : undefined), [query]);
  const server = DETAIL.has(slug) ? `/api/v1/books/detail-reports/${slug}` : slug === CASH_BASIS ? "/api/v1/books/cash-basis" : null;
  const source = SOURCES[slug];
  const pnlMode = PNL_MODES[slug];
  const isTerms = slug === "terms-list";
  const baseTitle = reportNameFor(slug) ?? source?.title ?? query.get("type") ?? humanize(slug.replace(/-/g, "_"));
  const title = saved?.name ?? (customerFilter ? `${baseTitle}: ${customerFilter}` : baseTitle);

  const [from, setFrom] = useState(saved?.from ?? "");
  const [to, setTo] = useState(saved?.to ?? "");
  const [saving, setSaving] = useState(false);
  const [saveName, setSaveName] = useState(baseTitle);
  const [saveError, setSaveError] = useState("");
  useEffect(() => {
    setFrom(saved?.from ?? "");
    setTo(saved?.to ?? "");
  }, [saved]);

  const dates = [from && `from=${from}`, to && `to=${to}`].filter(Boolean).join("&");
  const resource = useResource<unknown>(server ? `${server}${dates ? `?${dates}` : ""}` : (source?.path ?? null));
  const notes = server ? ((resource.data as { notes?: string[] } | undefined)?.notes ?? []) : [];
  const months = useYearMonths("THIS_YEAR");
  const monthly = useMonthlyFigures(pnlMode ? months : []);

  const built = useMemo<Built | undefined>(() => {
    if (isTerms) return TERMS_BUILT;
    if (pnlMode) return monthly.rows && pnlBuilt(monthly.rows, pnlMode).built;
    if (server) return resource.data === undefined ? undefined : slug === CASH_BASIS ? cashBuilt(resource.data as CashData) : detailBuilt(resource.data as DetailData, dates ? `&${dates}` : "", customerFilter);
    if (!source || resource.data === undefined) return undefined;
    const raw = source.build(resource.data);
    // ?customer=<name> (from a customer's profile) narrows customer reports to that customer.
    const b = customerFilter ? { ...raw, rows: raw.rows.filter((r) => (r.customerName ?? r.customer ?? customerFilter) === customerFilter) } : raw;
    if (!b.dateKey || (!from && !to)) return b;
    const key = b.dateKey;
    return { ...b, rows: b.rows.filter((r) => { const d = String(r[key] ?? "").slice(0, 10); return (!from || d >= from) && (!to || d <= to); }) };
  }, [isTerms, pnlMode, monthly.rows, server, slug, source, resource.data, dates, from, to, customerFilter]);

  const connected = Boolean(server || source || pnlMode || isTerms);
  const loading = pnlMode ? monthly.loading : server || source ? resource.loading && resource.data === undefined : false;
  const error = pnlMode ? monthly.error : server || source ? resource.error : undefined;
  const hasDates = Boolean(server || built?.dateKey);

  function commit() {
    if (!saveName.trim()) return setSaveError("Give the report a name.");
    const now = new Date().toISOString();
    saveLocal<CustomReport>("custom-reports", { id: saved?.id ?? newId(), name: saveName.trim(), slug, from, to, createdBy: saved?.createdBy ?? email ?? "You", modifiedBy: email ?? "You", updatedAt: now });
    setSaving(false);
    toast("Saved to Custom reports.");
  }

  return (
    <div className="rp-page">
      <PageHeader
        title={title}
        description={!look.header ? undefined : `${company} · ${(server || built?.dateKey) && (from || to) ? `${from ? date(from) : "Start"} – ${to ? date(to) : date(isoDay())}` : pnlMode ? `January – ${monthLong(months[months.length - 1])}` : `As of ${date(isoDay())}`}`}
        back={{ to: saved ? "/reports/custom" : "/reports/standard", label: saved ? "Custom reports" : "Standard reports" }}
        actions={
          connected ? (
            <>
              <button type="button" className="rp-btn" disabled={!built} onClick={() => built && toCsv(title, built)}>
                <Download size={16} aria-hidden="true" /> Export CSV
              </button>
              {DETAIL.has(slug) && <EmailRegularly report={slug} className="rp-btn" />}
              <button type="button" className="rp-btn" onClick={() => window.print()}>
                <Printer size={16} aria-hidden="true" /> Print
              </button>
              <button
                type="button"
                className="rp-btn rp-btn-primary"
                onClick={() => {
                  setSaveName(title);
                  setSaveError("");
                  setSaving(true);
                }}
              >
                Save Customisations
              </button>
            </>
          ) : undefined
        }
      />
      {!connected ? (
        <div className="rp-panel">
          <EmptyState
            title="This report isn't connected to data yet"
            body="It's in the report list so you can favourite it, but the accounting API doesn't supply these figures yet."
            action={<Link to="/reports/standard" className="rp-btn">Back to Standard reports</Link>}
          />
        </div>
      ) : (
        <>
          {hasDates && (
            <div className="rp-filter no-print">
              <label className="rp-field">
                <span>From</span>
                <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="rp-field">
                <span>To</span>
                <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
              </label>
              {(from || to) && (
                <button type="button" className="rp-link" onClick={() => { setFrom(""); setTo(""); }}>
                  Clear dates
                </button>
              )}
            </div>
          )}
          {error ? (
            <ErrorState message={error} onRetry={pnlMode ? monthly.reload : resource.reload} />
          ) : loading || !built ? (
            <SkeletonRows rows={8} cols={5} />
          ) : (
            <>
              <Table built={built} title={title} look={look} />
              {look.number === "Thousands" && <p className="rp-muted">Figures are in thousands of {currency}.</p>}
              {notes.map((n) => (
                <p key={n} className="rp-muted">{n}</p>
              ))}
              {look.footer && <p className="rp-report-foot">{company} · Prepared {dateTime(new Date())}</p>}
            </>
          )}
        </>
      )}
      {saving && (
        <Modal
          title="Save Customisations"
          width={480}
          onClose={() => setSaving(false)}
          footer={
            <>
              <button type="button" className="rp-btn" onClick={() => setSaving(false)}>
                Cancel
              </button>
              <button type="button" className="rp-btn rp-btn-primary" onClick={commit}>
                Save
              </button>
            </>
          }
        >
          <label className="rp-field">
            <span>Report name</span>
            <input autoFocus value={saveName} onChange={(e) => setSaveName(e.target.value)} aria-invalid={Boolean(saveError)} />
            {saveError && <small className="rp-error">{saveError}</small>}
          </label>
          <p className="rp-muted">It keeps its date range and appears under Custom reports.</p>
        </Modal>
      )}
    </div>
  );
}
