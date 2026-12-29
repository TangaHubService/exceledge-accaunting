import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useFeedback } from "../components/feedback";
import { Footer, FormError, useSubmit } from "../components/forms";
import { locationName } from "../components/txn/tags";
import { Badge, Drawer, EmptyState, Field, Loadable, PageHeader } from "../components/ui";
import { useCompany } from "../lib/company";
import { amount } from "../lib/format";
import { usePreferences } from "../lib/preferences";
import { Link, setQueryParam, useLocation } from "../lib/router";
import { useResource, useSession } from "../lib/session";

type Dimension = { id: string; kind: "COST_CENTRE" | "PROJECT"; code: string; name: string; isActive: boolean; createdAt: string };
type Kind = Dimension["kind"] | "BRANCH";
type Tag = Pick<Dimension, "id" | "code" | "name" | "isActive">;
type Location = { id: string; name: string | null; code: string | null; externalErpBranchId: string; isActive: boolean };
type ReportRow = { key: string; name: string | null; income: number; expenses: number; profit: number; debit: number; credit: number };

const KINDS = [
  { value: "COST_CENTRE", label: "Classes", one: "class", report: "profit-and-loss-by-class" },
  { value: "PROJECT", label: "Projects", one: "project", report: "profit-and-loss-by-project" },
  { value: "BRANCH", label: "Locations", one: "location", report: "profit-and-loss-by-location" },
];

export function Dimensions() {
  const { can, api } = useSession();
  const { toast } = useFeedback();
  const { currency } = useCompany();
  const { query } = useLocation();
  const kind = KINDS.find((k) => k.value === query.get("kind"))?.value ?? "COST_CENTRE";
  const list = useResource<Dimension[]>("/api/v1/books/dimensions");
  const report = useResource<ReportRow[]>(`/api/v1/books/dimensions/report?kind=${kind}`);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Tag | null>(null);
  const manage = can(kind === "BRANCH" ? "setup:prepare" : "budget:manage");
  const { one, report: reportSlug } = KINDS.find((k) => k.value === kind)!;
  const locations = useResource<Location[]>(can("setup:view") ? "/api/v1/setup/branches" : null);
  const source: { data?: unknown; error?: string; loading: boolean; reload: () => void } = kind === "BRANCH" ? locations : list;
  const prefs = usePreferences("adv-categories", { classes: false, locations: false });
  const off = prefs.loaded && ((kind === "COST_CENTRE" && prefs.values.classes !== true) || (kind === "BRANCH" && prefs.values.locations !== true));

  async function toggle(d: Tag) {
    try {
      await api(kind === "BRANCH" ? `/api/v1/setup/branches/${d.id}` : `/api/v1/books/dimensions/${d.id}`, { method: "PATCH", body: JSON.stringify({ isActive: !d.isActive }) });
      toast(`${d.name} ${d.isActive ? "deactivated" : "reactivated"}`);
      source.reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  const rows: Tag[] = kind === "BRANCH" ? (locations.data ?? []).map((l) => ({ id: l.id, code: l.code ?? "—", name: locationName(l), isActive: l.isActive })) : (list.data ?? []).filter((d) => d.kind === kind);
  const totals = (report.data ?? []).reduce((t, r) => ({ income: t.income + r.income, expenses: t.expenses + r.expenses, profit: t.profit + r.profit }), { income: 0, expenses: 0, profit: 0 });

  return (
    <>
      <PageHeader
        title="Classes, locations and projects"
        description="Choose a class or project on a line, and a location on a whole transaction, to see profit for each part of the business."
        actions={
          manage && (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden="true" />
              New {one}
            </button>
          )
        }
      />

      <div className="tabs" role="tablist">
        {KINDS.map((k) => (
          <button key={k.value} type="button" role="tab" aria-selected={kind === k.value} className={`tab ${kind === k.value ? "on" : ""}`} onClick={() => setQueryParam("kind", k.value === "COST_CENTRE" ? null : k.value)}>
            {k.label}
          </button>
        ))}
      </div>

      {off ? (
        <p className="notice-inline">
          {kind === "BRANCH" ? "Locations" : "Classes"} are turned off, so forms don't ask for one. <Link to="/settings/advanced">Turn them on in Advanced settings</Link>
        </p>
      ) : null}
          <h2 className="section-title" style={{ marginBottom: 8 }}>
            {KINDS.find((k) => k.value === kind)!.label}
          </h2>
          <Loadable resource={source}>
            {() =>
              rows.length === 0 ? (
                <div className="panel" style={{ marginBottom: 20 }}>
                  <EmptyState title={`No ${KINDS.find((k) => k.value === kind)!.label.toLowerCase()} yet`} body={`Create one, then choose it on your sales, bills and expenses to report by it.`} />
                </div>
              ) : (
                <div className="table-wrap" style={{ marginBottom: 20 }}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th style={{ width: 120 }}>Code</th>
                        <th>Name</th>
                        <th>Status</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((d) => (
                        <tr key={d.id} className={d.isActive ? undefined : "row-inactive"}>
                          <td className="mono">{d.code}</td>
                          <td>{d.name}</td>
                          <td>
                            <Badge tone={d.isActive ? "positive" : "neutral"}>{d.isActive ? "Active" : "Inactive"}</Badge>
                          </td>
                          <td className="num nowrap">
                            {manage && (
                              <>
                                <button type="button" className="btn btn-sm" onClick={() => setRenaming(d)}>
                                  Rename
                                </button>{" "}
                                <button type="button" className="btn btn-sm" onClick={() => void toggle(d)}>
                                  {d.isActive ? "Deactivate" : "Reactivate"}
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            }
          </Loadable>

      <h2 className="section-title" style={{ marginBottom: 8 }}>
        Profit by {one}
      </h2>
      <p style={{ margin: "0 0 8px" }}><Link to={`/reports/view/${reportSlug}`}>Open profit and loss by {one}</Link></p>
      <Loadable resource={report}>
        {(data) =>
          data.length === 0 ? (
            <div className="panel">
              <EmptyState title="Nothing posted yet" body="Posted journals tagged this way will be summarised here." />
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{one[0].toUpperCase() + one.slice(1)}</th>
                    <th className="num">Income ({currency})</th>
                    <th className="num">Expenses ({currency})</th>
                    <th className="num">Profit ({currency})</th>
                    <th className="num">Debits</th>
                    <th className="num">Credits</th>
                  </tr>
                </thead>
                <tbody>
                  {data.map((r) => (
                    <tr key={r.key}>
                      <td>
                        {r.key === "Unassigned" ? "Not specified" : (r.name ?? r.key)}
                        {kind !== "BRANCH" && r.name && r.name !== r.key && <span className="sub mono">{r.key}</span>}
                      </td>
                      <td className="num">{amount(r.income)}</td>
                      <td className="num">{amount(r.expenses)}</td>
                      <td className={`num ${r.profit < 0 ? "text-negative" : ""}`}>{amount(r.profit)}</td>
                      <td className="num muted">{amount(r.debit)}</td>
                      <td className="num muted">{amount(r.credit)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td className="num">{amount(totals.income)}</td>
                    <td className="num">{amount(totals.expenses)}</td>
                    <td className="num">{amount(totals.profit)}</td>
                    <td />
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        }
      </Loadable>

      {creating && (
        <DimensionForm
          kind={kind as Kind}
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            source.reload();
          }}
        />
      )}
      {renaming && (
        <RenameForm
          dimension={renaming}
          kind={kind as Kind}
          onClose={() => setRenaming(null)}
          onSaved={() => {
            setRenaming(null);
            source.reload();
            report.reload();
          }}
        />
      )}
    </>
  );
}

function DimensionForm({ kind, onClose, onSaved }: { kind: Kind; onClose: () => void; onSaved: () => void }) {
  const { api } = useSession();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const { busy, error, run } = useSubmit(onSaved);
  const one = KINDS.find((k) => k.value === kind)!.one;
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      if (kind === "BRANCH") await api("/api/v1/setup/branches", { method: "POST", body: JSON.stringify({ name: name.trim(), code: code.trim() || null }) });
      else await api("/api/v1/books/dimensions", { method: "POST", body: JSON.stringify({ kind, code: code.trim(), name: name.trim() }) });
      return `${name.trim()} created`;
    });
  }
  return (
    <Drawer title={`New ${one}`} onClose={onClose} footer={<Footer onCancel={onClose} busy={busy} label="Create" formId="dimension-form" />}>
      <FormError message={error} />
      <form id="dimension-form" onSubmit={submit} className="form-grid">
        <Field label="Name" required>
          <input className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "BRANCH" ? "Kigali shop" : kind === "PROJECT" ? "Office fit-out" : "Retail"} />
        </Field>
        <Field label="Code" required={kind !== "BRANCH"} hint={kind === "BRANCH" ? "Optional short code." : "A short code used in imports and exports."}>
          <input className="input" required={kind !== "BRANCH"} maxLength={30} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder={kind === "BRANCH" ? "KGL" : "RETAIL"} />
        </Field>
        {kind === "BRANCH" ? <p className="muted span-2">Branches in Excel Edge come in by themselves: sync them under Settings, Company, Branches.</p> : null}
      </form>
    </Drawer>
  );
}

function RenameForm({ dimension, kind, onClose, onSaved }: { dimension: Tag; kind: Kind; onClose: () => void; onSaved: () => void }) {
  const { api } = useSession();
  const [name, setName] = useState(dimension.name);
  const { busy, error, run } = useSubmit(onSaved);
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api(kind === "BRANCH" ? `/api/v1/setup/branches/${dimension.id}` : `/api/v1/books/dimensions/${dimension.id}`, { method: "PATCH", body: JSON.stringify({ name: name.trim() }) });
      return "Renamed";
    });
  }
  return (
    <Drawer title={`Rename ${dimension.name}`} onClose={onClose} footer={<Footer onCancel={onClose} busy={busy} label="Save" formId="rename-dimension-form" />}>
      <FormError message={error} />
      <form id="rename-dimension-form" onSubmit={submit}>
        <Field label="Name" required>
          <input className="input" required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </Drawer>
  );
}
