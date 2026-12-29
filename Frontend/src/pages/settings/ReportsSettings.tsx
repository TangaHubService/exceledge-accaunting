import { Info } from "lucide-react";
import { useState } from "react";
import { useFeedback } from "../../components/feedback";
import { SettingsToggle } from "../../components/settings/SettingsToggle";
import { useCompany } from "../../lib/company";
import type { Prefs } from "../../lib/preferences";
import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { ErrorState, SkeletonRows } from "../../components/ui";
import { date, isoDay } from "../../lib/format";
import { lookClass, lookFigure, REPORT_LOOK_DEFAULTS, useReportLook } from "../../lib/report-look";
import { useResource, useSession } from "../../lib/session";
import type { StatementPack } from "../Statements";

const VISUAL = [
  { id: "header", label: "Company and dates under the title" },
  { id: "footer", label: "Footer with the date it was prepared" },
  { id: "column", label: "Shade the figures" },
  { id: "banded", label: "Shade every second row" },
  { id: "empty", label: "Show a dash where there is no value" },
  { id: "grid", label: "Lines between rows" },
] as const;
const FORMATTING = [
  { id: "number", label: "Numbers" },
  { id: "view", label: "Row height" },
] as const;
const CHOICES: Record<string, string[]> = { number: ["1,234", "1,234.00", "Thousands"], view: ["Comfortable", "Compact"] };

export function ReportsSettings() {
  const { toast } = useFeedback();
  const company = useCompany();
  const prefs = useReportLook();
  const { can } = useSession();
  const to = isoDay();
  const from = `${to.slice(0, 4)}-01-01`;
  const pack = useResource<StatementPack>(can("report:view") ? `/api/v1/books/statements?from=${from}&to=${to}` : null);
  const [draft, setDraft] = useState<Prefs | null>(null);
  const [busy, setBusy] = useState(false);
  const look = draft ?? prefs.values;
  const set = (key: string, value: string | boolean) => setDraft({ ...look, [key]: value });
  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      await prefs.save(draft);
      setDraft(null);
      toast("Report settings saved");
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsLayout
      title="Reports"
      subtitle="Choose how your reports look. The preview uses your own figures."
      footer={
        <footer className="ee-settings-actions-bar">
          <button type="button" className="btn ee-btn-outline-blue" disabled={!prefs.canEdit} onClick={() => setDraft(REPORT_LOOK_DEFAULTS)}>
            Reset to default
          </button>
          <div className="ee-settings-actions-right">
            <button type="button" className="btn ee-btn-outline-blue" disabled={!draft} onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={!draft || busy || !prefs.canEdit} onClick={() => void save()}>
              Save changes
            </button>
          </div>
        </footer>
      }
    >
      <div className="ee-settings-reports">
        <div className="ee-settings-reports-opts">
          <div className="ee-settings-info">
            <Info size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>These settings apply to the lists you open from All reports and to your Custom reports. Profit and loss, balance sheet, trial balance and ageing keep their own layout.</span>
          </div>

          <h3 className="ee-settings-group-label">Look</h3>
          {VISUAL.map((item) => (
            <div key={item.id} className="ee-settings-row">
              <div className="ee-settings-row-label">{item.label}</div>
              <SettingsToggle label={item.label} on={Boolean(look[item.id])} disabled={!prefs.canEdit} onChange={(v) => set(item.id, v)} />
            </div>
          ))}
          <h3 className="ee-settings-group-label">Format</h3>
          {FORMATTING.map((item) => (
            <label key={item.id} className="ee-settings-row">
              <span className="ee-settings-row-label">{item.label}</span>
              <select className="ee-input-select" disabled={!prefs.canEdit} value={String(look[item.id])} onChange={(e) => set(item.id, e.target.value)}>
                {CHOICES[item.id].map((o) => <option key={o}>{o}</option>)}
              </select>
            </label>
          ))}
        </div>

        {can("report:view") && (
          <aside className="ee-settings-preview" aria-label="Preview with your own figures">
            <div className="ee-settings-preview-frame">
              <div className="ee-settings-preview-page">
                <h4>Profit and loss</h4>
                {look.header ? (
                  <p className="muted small">
                    {company.name} · {date(from)} – {date(to)}
                  </p>
                ) : null}
                {pack.error ? (
                  <ErrorState message={pack.error} onRetry={pack.reload} />
                ) : !pack.data ? (
                  <SkeletonRows rows={6} cols={2} />
                ) : (
                  <Preview pack={pack.data} look={look} />
                )}
                <p className="muted small">
                  Amounts in {look.number === "Thousands" ? `thousands of ${company.currency}` : company.currency}
                </p>
                {look.footer ? <div className="ee-settings-preview-foot">{company.name} · Prepared {date(to)}</div> : null}
              </div>
            </div>
          </aside>
        )}
      </div>
    </SettingsLayout>
  );
}

function Preview({ pack, look }: { pack: StatementPack; look: Prefs }) {
  const { income } = pack;
  const lines: Array<{ label: string; value?: number; strong?: boolean }> = [
    { label: "Income", strong: true },
    ...income.revenue.map((r) => ({ label: r.name, value: r.amount })),
    { label: "Total income", value: income.totalRevenue, strong: true },
    ...income.costOfSales.map((r) => ({ label: r.name, value: r.amount })),
    { label: "Gross profit", value: income.grossProfit, strong: true },
    ...[...income.operatingExpenses, ...income.otherExpenses].map((r) => ({ label: r.name, value: r.amount })),
    { label: "Net profit", value: income.profit, strong: true },
  ];
  return (
    <table className={`ee-settings-preview-table ${lookClass(look)}`}>
      <thead>
        <tr>
          <th>Account</th>
          <th className="num">Total</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i} className={l.strong ? "strong" : undefined}>
            <td>{l.label}</td>
            <td className="num">{l.value === undefined ? "" : lookFigure(look, l.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
