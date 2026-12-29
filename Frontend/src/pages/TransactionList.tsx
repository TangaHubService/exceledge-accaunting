import { FileSpreadsheet, FileText, Plus, Sheet } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type Column, DataTable } from "../components/DataTable";
import { useFeedback } from "../components/feedback";
import { Badge, DueStatus, EmptyState, ErrorState, Menu, PageHeader, Pagination } from "../components/ui";
import { amount, date } from "../lib/format";
import { useT } from "../lib/i18n";
import { type ListPageData, type ListRow, statusOf } from "../lib/lists";
import { toQuery, usePagedResource } from "../lib/pagination";
import { navigate, setQueryParam, useLocation } from "../lib/router";
import { useSession } from "../lib/session";

export type OpenRow = { kind: string; id: string };
type Props = {
  list: string;
  title: string;
  description: string;
  create?: { label: string; to: string; allowed: boolean };
  /** Other things to start from here, under More. */
  more?: Array<{ label: string; to: string; allowed: boolean }>;
  empty: { title: string; body: string };
  /** The record beside the list. Its address holds it, so it can be shared and reopened. */
  panel?: (row: OpenRow, done: { close: () => void; changed: () => void; open: (row: OpenRow) => void }) => ReactNode;
  onRow?: (row: ListRow) => void;
  action?: { label: string; show: (row: ListRow) => boolean; run: (row: ListRow) => void };
  children?: (reload: () => void) => ReactNode;
};

const decimals = (n: number) => (Math.abs(n % 1) > 0.004 ? 2 : 0);

/** One list page for every kind of document: search, tabs, filters, sorting, totals, export and a side panel. */
export function TransactionList({ list, title, description, create, more = [], empty, panel, onRow, action, children }: Props) {
  const t = useT();
  const { query } = useLocation();
  const { download } = useSession();
  const { toast } = useFeedback();
  const tab = query.get("tab") ?? "";
  const kind = query.get("kind") ?? "";
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  const [sort, dir] = (query.get("sort") ?? "date:desc").split(":") as [string, "asc" | "desc"];
  const [search, setSearch] = useState(query.get("q") ?? "");
  const [q, setQ] = useState(search.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQ(search.trim());
      setQueryParam("q", search.trim() || null);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const path = `/api/v1/workspace/lists/${list}`;
  const filters = { q, tab, kind, from, to, sort, dir };
  const res = usePagedResource<ListRow>(path, filters, { key: list });
  const data = res.data as ListPageData | undefined;
  const currentTab = tab || data?.tabs[0]?.key;
  const kinds = Object.entries(data?.kinds ?? {});
  const filtered = Boolean(q || kind || from || to);
  const base = data?.totals.currency ?? "RWF";

  const [viewKind, viewId] = (query.get("view") ?? "").split(":");
  const view = viewKind && viewId ? { kind: viewKind, id: viewId } : null;
  const show = (row: OpenRow | null) => setQueryParam("view", row ? `${row.kind}:${row.id}` : null);

  const sortable = (key: string, label: ReactNode, numeric = false) => (
    <button
      type="button"
      className="sort-btn"
      onClick={() => setQueryParam("sort", `${key}:${sort === key ? (dir === "asc" ? "desc" : "asc") : numeric || key === "date" ? "desc" : "asc"}`)}
      aria-label={`${typeof label === "string" ? label : key}${sort === key ? `, ${t(dir === "asc" ? "smallest first" : "largest first")}` : ""}`}
    >
      {label}
      {sort === key && <span aria-hidden="true">{dir === "asc" ? " ↑" : " ↓"}</span>}
    </button>
  );
  const inCurrency = (r: ListRow, n: number) => (
    <>
      {r.currency !== base && <span className="muted">{r.currency} </span>}
      {amount(n, decimals(n))}
    </>
  );

  const columns: Column<ListRow>[] = [
    { key: "date", header: sortable("date", t("Date")), className: "nowrap", render: (r) => date(r.date) },
    {
      key: "number",
      header: sortable("number", t("Number")),
      render: (r) => (
        <>
          <span className="strong nowrap">{r.number || t(data?.kinds[r.kind] ?? r.kind)}</span>
          {kinds.length > 1 && r.number && <span className="sub">{t(data?.kinds[r.kind] ?? r.kind)}</span>}
        </>
      ),
    },
    {
      key: "party",
      header: sortable("party", t(data?.columns.party ?? "Name")),
      render: (r) => (
        <>
          {r.party || <span className="muted">{t("No name")}</span>}
          {r.memo && <span className="sub list-memo">{r.memo}</span>}
        </>
      ),
    },
    ...(data?.columns.due ? [{ key: "due", header: sortable("due", t(data.columns.due)), className: "nowrap hide-md", render: (r: ListRow) => (r.due ? date(r.due) : "") }] : []),
    {
      key: "status",
      header: sortable("status", t("Status")),
      className: "hide-sm",
      render: (r) => {
        if (list === "bills" && r.status === "POSTED" && r.due) return <DueStatus dueDate={r.due} outstanding={r.open} />;
        const s = statusOf(list, r);
        return <Badge tone={s.tone}>{t(s.label)}</Badge>;
      },
    },
    { key: "amount", header: sortable("amount", t("Amount"), true), numeric: true, render: (r) => inCurrency(r, r.amount) },
    ...(data?.columns.open ? [{ key: "open", header: sortable("open", t(data.columns.open), true), numeric: true, className: "hide-sm", render: (r: ListRow) => (r.open ? <span className="strong">{inCurrency(r, r.open)}</span> : <span className="subtle">0</span>) }] : []),
    ...(action
      ? [
          {
            key: "act",
            header: <span className="sr-only">{t("Actions")}</span>,
            render: (r: ListRow) =>
              action.show(r) && (
                <button
                  type="button"
                  className="btn btn-sm nowrap"
                  onClick={(e) => {
                    e.stopPropagation();
                    action.run(r);
                  }}
                >
                  {t(action.label)}
                </button>
              ),
          },
        ]
      : []),
  ];

  const exportAs = (format: string) => download(`${path}${toQuery({ ...filters, format })}`, `${list}.${format}`).catch((e: Error) => toast(e.message, { error: true }));
  const others = more.filter((m) => m.allowed);

  return (
    <>
      <PageHeader
        title={t(title)}
        description={t(description)}
        actions={
          <>
            <Menu
              label={t("Export")}
              items={[
                { label: "Excel", icon: Sheet, onSelect: () => void exportAs("xlsx") },
                { label: "CSV", icon: FileSpreadsheet, onSelect: () => void exportAs("csv") },
                { label: "PDF", icon: FileText, onSelect: () => void exportAs("pdf") },
              ]}
            />
            {others.length > 0 && <Menu label={t("More")} items={others.map((m) => ({ label: t(m.label), onSelect: () => navigate(m.to) }))} />}
            {create?.allowed && (
              <button type="button" className="btn btn-primary" onClick={() => navigate(create.to)}>
                <Plus size={16} aria-hidden="true" />
                {t(create.label)}
              </button>
            )}
          </>
        }
      />

      {(data?.tabs.length ?? 0) > 1 && (
        <div className="tabs list-tabs" role="tablist" aria-label={t("Status")}>
          {data!.tabs.map((x, i) => (
            <button key={x.key} type="button" role="tab" aria-selected={currentTab === x.key} className={`tab ${currentTab === x.key ? "on" : ""}`} onClick={() => setQueryParam("tab", i === 0 ? null : x.key)}>
              {t(x.label)} <span className="cust-tab-count">{x.count}</span>
            </button>
          ))}
        </div>
      )}

      <div className="filter-bar">
        <input className="input search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Search name, number, note or amount")} aria-label={t("Search")} />
        {kinds.length > 1 && (
          <select className="input list-kind" value={kind} onChange={(e) => setQueryParam("kind", e.target.value || null)} aria-label={t("Type")}>
            <option value="">{t("All types")}</option>
            {kinds.map(([k, label]) => (
              <option key={k} value={k}>
                {t(label)}
              </option>
            ))}
          </select>
        )}
        <label className="list-date">
          <span>{t("From")}</span>
          <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setQueryParam("from", e.target.value || null)} />
        </label>
        <label className="list-date">
          <span>{t("To")}</span>
          <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setQueryParam("to", e.target.value || null)} />
        </label>
        {filtered && (
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              setSearch("");
              for (const k of ["q", "kind", "from", "to"]) setQueryParam(k, null);
            }}
          >
            {t("Clear")}
          </button>
        )}
      </div>

      {res.error && !data ? (
        <div className="panel">
          <ErrorState message={res.error} onRetry={res.reload} />
        </div>
      ) : (
        <>
          {res.error && <p className="notice-inline" role="alert">{res.error}</p>}
          <DataTable
            columns={columns}
            rows={res.rows}
            loading={res.loading}
            rowKey={(r) => r.id}
            onRowClick={onRow ?? (panel ? (r) => show(r) : undefined)}
            pageSize={res.pageSize}
            showPagination={false}
            empty={
              filtered || (data?.tabs[0] && currentTab !== data.tabs[0].key) ? (
                <EmptyState title={t("Nothing matches")} body={t("Try another search, date or tab.")} />
              ) : (
                <EmptyState
                  title={t(empty.title)}
                  body={t(empty.body)}
                  action={
                    create?.allowed && (
                      <button type="button" className="btn btn-primary" onClick={() => navigate(create.to)}>
                        {t(create.label)}
                      </button>
                    )
                  }
                />
              )
            }
          />
          {data && data.total > 0 && (
            <div className="list-totals">
              <span>{t("{n} in this list", { n: data.total })}</span>
              <span>
                {t("Total")} <strong>{`${base} ${amount(data.totals.amount, decimals(data.totals.amount))}`}</strong>
              </span>
              {data.columns.open && (
                <span>
                  {t(data.columns.open)} <strong>{`${base} ${amount(data.totals.open, decimals(data.totals.open))}`}</strong>
                </span>
              )}
            </div>
          )}
          <Pagination page={res.page} pageSize={res.pageSize} total={res.total} onPage={res.setPage} onPageSize={res.setPageSize} />
        </>
      )}

      {view && panel?.(view, { close: () => show(null), changed: res.reload, open: show })}
      {children?.(res.reload)}
    </>
  );
}

