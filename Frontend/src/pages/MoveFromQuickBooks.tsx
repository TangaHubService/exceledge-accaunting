import { Check, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { type Column, DataTable } from "../components/DataTable";
import { Select } from "../components/Select";
import { Badge, Field, Loadable, PageHeader } from "../components/ui";
import { amount, isoDay, plural } from "../lib/format";
import { useT } from "../lib/i18n";
import { Link } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import { headerRow, readTable } from "../lib/table-file";

type Progress = Record<"years" | "accounts" | "customers" | "suppliers" | "items" | "invoices" | "bills" | "opening", number>;
type Step = { title: string; text: string; links: Array<{ to: string; label: string; count?: keyof Progress }> };

const STEPS: Step[] = [
  { title: "Set up the company", text: "Your first financial year here must start on the day you change over. Opening balances are posted on that day.", links: [{ to: "/setup", label: "Company setup", count: "years" }] },
  {
    title: "Bring in the lists",
    text: "In QuickBooks, export each list to Excel. Accounts come first, because the other lists use them.",
    links: [
      { to: "/import-data/chart-of-accounts", label: "Chart of accounts", count: "accounts" },
      { to: "/customers/import", label: "Customers", count: "customers" },
      { to: "/suppliers/import", label: "Suppliers", count: "suppliers" },
      { to: "/products-services/import", label: "Products and services", count: "items" },
    ],
  },
  {
    title: "Bring in what is still unpaid",
    text: "Export Open Invoices and Unpaid Bills as of the day before you change over. Import only what is still owed, not paid invoices.",
    links: [{ to: "/import-data/open-invoices", label: "Open invoices", count: "invoices" }, { to: "/import-data/open-bills", label: "Open bills", count: "bills" }],
  },
  {
    title: "Enter the other opening balances",
    text: "Take them from the QuickBooks trial balance for the same day. Leave out receivables and payables, because step 3 already posted them, and put the difference in Opening Balance Equity.",
    links: [{ to: "/setup?section=OPENING_BALANCES", label: "Opening balances", count: "opening" }],
  },
  { title: "Bring in anything newer", text: "Transactions dated after the change-over can be imported by type, or typed in.", links: [{ to: "/import-data", label: "All imports" }] },
];

export function MoveFromQuickBooks() {
  const t = useT();
  const progress = useResource<Progress>("/api/v1/imports/progress");
  return (
    <div className="cust-import">
      <PageHeader title={t("Move from QuickBooks")} back={{ to: "/import-data", label: t("Import data") }} description={t("Follow the steps in order. The last one checks that both systems show the same balances.")} />
      <Loadable resource={progress}>
        {(done) => (
          <ol className="move-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="panel panel-body">
                <h3>{i + 1}. {t(s.title)}</h3>
                <p className="muted">{t(s.text)}</p>
                <div className="move-links">
                  {s.links.map((l) => (
                    <Link key={l.to} to={l.to} className="btn">
                      {t(l.label)}
                      {l.count && done[l.count] > 0 && <span className="move-count"><Check size={14} aria-hidden="true" /> {done[l.count].toLocaleString("en-US")}</span>}
                    </Link>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Loadable>
      <Compare />
    </div>
  );
}

type Kind = "trial-balance" | "customers" | "suppliers";
type Row = { name: string; theirs: number; ours: number; difference: number; open: string | null };
type Result = { asOf: string; rows: Row[]; problems: Array<{ row: number; name: string; error: string }>; different: number; matches: boolean; totals: { theirs: number; ours: number } };
const KINDS = [
  { value: "trial-balance", label: "Trial Balance" },
  { value: "customers", label: "A/R Ageing Summary (customers)" },
  { value: "suppliers", label: "A/P Ageing Summary (suppliers)" },
];
const is = (cell: string, ...words: string[]) => words.includes(cell.trim().toLowerCase());

/** Reads the report: names in the first column, then debit and credit, or a total. */
function reportRows(table: string[][], kind: Kind) {
  const amounts = kind === "trial-balance" ? ["debit", "credit"] : ["total", "balance", "open balance"];
  const start = headerRow(table, (c) => is(c, ...amounts));
  const head = table[start] ?? [];
  const at = (...w: string[]) => head.findIndex((c) => is(c, ...w));
  const [debit, credit, total] = [at("debit"), at("credit"), at("total", "balance", "open balance")];
  if (kind === "trial-balance" ? debit < 0 || credit < 0 : total < 0) throw new Error(kind === "trial-balance" ? "This file has no Debit and Credit columns. Export the Trial Balance report." : "This file has no Total column. Export the ageing summary report.");
  const cell = (r: string[], i: number) => (i < 0 ? "" : (r[i] ?? "").trim());
  return table
    .slice(start + 1)
    .map((r) => (kind === "trial-balance" ? { name: cell(r, 0), debit: cell(r, debit), credit: cell(r, credit) } : { name: cell(r, 0), balance: cell(r, total) }))
    // Headings and the "printed on" line carry no amounts.
    .filter((r) => r.name && ("balance" in r ? r.balance : r.debit || r.credit));
}

function Compare() {
  const t = useT();
  const { api } = useSession();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>("trial-balance");
  const [asOf, setAsOf] = useState(isoDay());
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [onlyDifferent, setOnlyDifferent] = useState(true);

  async function compare() {
    if (!file || !asOf) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const rows = reportRows(await readTable(file, api), kind);
      if (!rows.length) throw new Error("No balances were found in this file");
      const res = await api<Result>("/api/v1/imports/compare", { method: "POST", body: JSON.stringify({ kind, asOf, rows }) });
      setResult(res);
      setOnlyDifferent(res.different > 0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<Row>[] = [
    { key: "name", header: t(kind === "trial-balance" ? "Account" : "Name"), sortValue: (r) => r.name, render: (r) => (r.open ? <Link to={r.open}>{r.name}</Link> : r.name) },
    { key: "theirs", header: "QuickBooks", numeric: true, sortValue: (r) => r.theirs, render: (r) => amount(r.theirs, 2) },
    { key: "ours", header: t("Here"), numeric: true, sortValue: (r) => r.ours, render: (r) => amount(r.ours, 2) },
    { key: "difference", header: t("Difference"), numeric: true, sortValue: (r) => Math.abs(r.difference), render: (r) => (r.difference ? <strong className="text-negative">{amount(r.difference, 2)}</strong> : <span className="text-positive">{t("Same")}</span>) },
  ];

  return (
    <section className="panel panel-body cust-import-step">
      <h3>{STEPS.length + 1}. {t("Compare the balances")}</h3>
      <p className="muted">{t("Export the report from QuickBooks for one date, then upload it. Nothing is saved or changed.")}</p>
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="move-compare">
        <Field label={t("Report")}>
          <Select value={kind} searchable={false} aria-label={t("Report")} onChange={(v) => { setKind(v as Kind); setResult(null); }} options={KINDS.map((k) => ({ ...k, label: t(k.label) }))} />
        </Field>
        <Field label={t("As of")}>
          <input className="input" type="date" value={asOf} onChange={(e) => { setAsOf(e.target.value); setResult(null); }} />
        </Field>
        <button type="button" className="btn" onClick={() => input.current?.click()}><Upload size={15} aria-hidden="true" /> {file ? file.name : t("Choose a file")}</button>
        <button type="button" className="btn btn-primary" disabled={!file || !asOf || busy} onClick={() => void compare()}>{t(busy ? "Comparing…" : "Compare")}</button>
        <input ref={input} type="file" accept=".xlsx,.csv,text/csv" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); setError(""); e.target.value = ""; }} />
      </div>
      {result && (
        <>
          <p>
            {result.matches ? <Badge tone="positive">{t("Everything matches")}</Badge> : <Badge tone="negative">{plural(result.different + result.problems.length, t("difference"))}</Badge>}
          </p>
          {result.problems.length > 0 && (
            <div className="notice warning">
              <strong>{t("Not compared, because they aren't in this company's lists:")}</strong>
              <ul>{result.problems.slice(0, 20).map((p) => <li key={`${p.row}${p.name}`}>{p.error}</li>)}</ul>
              {result.problems.length > 20 && <p>+{result.problems.length - 20}</p>}
            </div>
          )}
          <label className="check"><input type="checkbox" checked={onlyDifferent} onChange={(e) => setOnlyDifferent(e.target.checked)} /> {t("Show only differences")}</label>
          <DataTable columns={columns} rows={onlyDifferent ? result.rows.filter((r) => r.difference) : result.rows} rowKey={(r) => r.name + (r.open ?? "")} empty={t("No differences")} />
        </>
      )}
    </section>
  );
}
