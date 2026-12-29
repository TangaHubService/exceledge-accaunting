import { Mail, MoreVertical, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import { type Column, DataTable } from "../components/DataTable";
import { useFeedback } from "../components/feedback";
import { Footer, FormError, useSubmit } from "../components/forms";
import { Badge, Drawer, EmptyState, Field, Loadable, Menu, PageHeader, type Tone } from "../components/ui";
import { calendarDate, dateTime, isoDay } from "../lib/format";
import { useT } from "../lib/i18n";
import { Link, setQueryParam, useLocation } from "../lib/router";
import { useResource, useSession } from "../lib/session";

type Interval = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
type Schedule = {
  id: string; report: string; name: string; period: string; format: "pdf" | "xlsx" | "csv"; recipients: string; message: string | null;
  interval: Interval; every: number; startDate: string; nextDate: string | null; isActive: boolean;
  last: { status: "PENDING" | "SENT" | "FAILED" | "CANCELLED"; sentAt: string | null; lastError: string | null } | null;
};
type Options = { reports: Array<{ id: string; name: string }>; periods: Array<{ id: string; name: string }>; emailReady: boolean };

const UNIT: Record<Interval, [string, string]> = { DAILY: ["day", "days"], WEEKLY: ["week", "weeks"], MONTHLY: ["month", "months"], YEARLY: ["year", "years"] };
const FORMATS = [["pdf", "PDF"], ["xlsx", "Excel"], ["csv", "CSV"]] as const;
const LAST: Record<string, { label: string; tone: Tone }> = { PENDING: { label: "Waiting", tone: "warning" }, SENT: { label: "Sent", tone: "positive" }, FAILED: { label: "Not sent", tone: "negative" }, CANCELLED: { label: "Stopped", tone: "neutral" } };
const BASE = "/api/v1/report-schedules";

/** Reports the system emails by itself, to an owner or accountant for example. */
export function ScheduledReports() {
  const t = useT();
  const { api, can } = useSession();
  const { toast, confirm } = useFeedback();
  const { query } = useLocation();
  const manage = can("close:manage");
  const list = useResource<Schedule[]>(BASE);
  const options = useResource<Options>(`${BASE}/options`);
  const [editing, setEditing] = useState<Schedule | null>(null);
  // ?new=<report> comes from the "Email regularly" button on a report.
  const asked = query.get("new");
  const open = editing !== null || asked !== null;
  const close = useCallback(() => (setEditing(null), setQueryParam("new", null)), []);
  const ready = options.data?.emailReady ?? true;

  async function send(s: Schedule) {
    if (!(await confirm({ title: t("Send this report now?"), body: `${s.name}: ${s.recipients}`, confirmLabel: t("Send now") }))) return;
    try {
      await api(`${BASE}/${s.id}/send`, { method: "POST", body: "{}" });
      toast(t("The report is waiting to be sent"));
      list.reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }
  async function remove(s: Schedule) {
    if (!(await confirm({ title: t("Stop sending this report?"), body: t("The schedule is deleted, and any email still waiting is not sent. Emails already sent stay on the list."), confirmLabel: t("Delete"), danger: true }))) return;
    try {
      await api(`${BASE}/${s.id}`, { method: "DELETE" });
      toast(t("Schedule deleted"));
      list.reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  const often = (s: Schedule) => (s.every === 1 ? t(`Every ${UNIT[s.interval][0]}`) : `${t("Every")} ${s.every} ${t(UNIT[s.interval][1])}`);
  const next = (s: Schedule) => (!s.isActive ? <Badge>{t("Off")}</Badge> : s.nextDate ? calendarDate(s.nextDate) : "—");
  const columns: Column<Schedule>[] = [
    {
      key: "name", header: t("Report"), sortValue: (s) => s.name,
      render: (s) => (
        <>
          <span className="strong">{t(s.name)}</span>
          <span className="sub">{t(options.data?.periods.find((p) => p.id === s.period)?.name ?? "")} · {FORMATS.find(([f]) => f === s.format)?.[1]}</span>
          <span className="sub show-sm">{s.recipients}</span>
        </>
      ),
    },
    { key: "to", header: t("To"), className: "hide-sm", render: (s) => s.recipients },
    { key: "often", header: t("How often"), className: "hide-sm", render: often },
    { key: "next", header: t("Next email"), sortValue: (s) => s.nextDate ?? "", render: (s) => <>{next(s)}<span className="sub show-sm">{often(s)}</span></> },
    {
      key: "last", header: t("Last email"), className: "hide-sm",
      render: (s) => (s.last ? <><Badge tone={LAST[s.last.status].tone}>{t(LAST[s.last.status].label)}</Badge>{s.last.sentAt && <span className="sub">{dateTime(s.last.sentAt)}</span>}{s.last.status === "FAILED" && <span className="sub">{s.last.lastError}</span>}</> : <span className="muted">{t("None yet")}</span>),
    },
    ...(manage
      ? [{
          key: "act", header: <span className="sr-only">{t("Actions")}</span>, width: 56,
          render: (s: Schedule) => (
            <Menu
              label={<MoreVertical size={18} aria-hidden="true" />}
              ariaLabel={`${t("Actions")}: ${s.name}`}
              triggerClassName="icon-button"
              items={[
                { label: t("Edit"), icon: Pencil, onSelect: () => setEditing(s) },
                ...(ready ? [{ label: t("Send now"), icon: Send, onSelect: () => void send(s) }] : []),
                { label: t("Delete"), icon: Trash2, onSelect: () => void remove(s) },
              ]}
            />
          ),
        }]
      : []),
  ];

  return (
    <>
      <PageHeader
        title={t("Scheduled reports")}
        description={t("Reports the system emails by itself, on the days you choose.")}
        actions={manage && <button type="button" className="btn btn-primary" onClick={() => setQueryParam("new", "1")}><Plus size={16} aria-hidden="true" />{t("New schedule")}</button>}
      />
      {!ready && <p className="notice">{t("Not available yet: email isn't set up on the server. You can save schedules, and they start sending once it is.")}</p>}
      <Loadable resource={list}>
        {(rows) => (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(s) => s.id}
            empty={<EmptyState title={t("No scheduled reports yet")} body={t("Send the profit and loss to the owner every month, for example.")} action={manage ? <button type="button" className="btn btn-primary" onClick={() => setQueryParam("new", "1")}>{t("New schedule")}</button> : undefined} />}
          />
        )}
      </Loadable>
      {can("ar:view") && <p className="small" style={{ marginTop: 12 }}><Link to="/emails"><Mail size={14} aria-hidden="true" /> {t("See every email sent")}</Link></p>}
      {open && manage && options.data && <ScheduleForm key={editing?.id ?? "new"} options={options.data} schedule={editing} report={asked ?? ""} onClose={close} onSaved={() => (close(), list.reload())} />}
    </>
  );
}

function ScheduleForm({ options, schedule, report, onClose, onSaved }: { options: Options; schedule: Schedule | null; report: string; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const { api } = useSession();
  const { busy, error, run } = useSubmit(onSaved);
  const [f, setF] = useState({
    report: schedule?.report ?? (options.reports.some((r) => r.id === report) ? report : ""),
    period: schedule?.period ?? "LAST_MONTH",
    format: schedule?.format ?? "pdf",
    recipients: schedule?.recipients ?? "",
    message: schedule?.message ?? "",
    interval: schedule?.interval ?? "MONTHLY",
    every: String(schedule?.every ?? 1),
    startDate: schedule?.startDate.slice(0, 10) ?? isoDay(),
    isActive: schedule?.isActive ?? true,
  });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof f, string>>>({});
  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) => (setF((x) => ({ ...x, [key]: value })), setErrors((e) => ({ ...e, [key]: undefined })));

  function save(e: React.FormEvent) {
    e.preventDefault();
    const list = f.recipients.split(/[,;]/).map((a) => a.trim()).filter(Boolean);
    const wrong = list.find((a) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a));
    const every = Number(f.every);
    const found: typeof errors = {
      report: f.report ? undefined : t("Choose a report"),
      recipients: !list.length ? t("Enter at least one email address") : wrong ? `${wrong}: ${t("not a valid email address")}` : list.length > 10 ? t("At most 10 addresses") : undefined,
      every: Number.isInteger(every) && every >= 1 && every <= 99 ? undefined : t("A whole number from 1 to 99"),
      startDate: !f.startDate ? t("Choose a date") : !schedule && f.startDate < isoDay() ? t("The first email can't be in the past") : undefined,
    };
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    void run(async () => {
      await api(schedule ? `${BASE}/${schedule.id}` : BASE, { method: schedule ? "PUT" : "POST", body: JSON.stringify({ ...f, every }) });
      return t("Schedule saved");
    });
  }

  return (
    <Drawer title={t(schedule ? "Edit schedule" : "New schedule")} onClose={onClose} footer={<Footer onCancel={onClose} busy={busy} label={t("Save")} formId="report-schedule" />}>
      <form id="report-schedule" onSubmit={save} noValidate>
        <FormError message={error} />
        <div className="form-grid">
          <Field label={t("Report")} required error={errors.report} className="span-2">
            <select className="input" value={f.report} onChange={(e) => set("report", e.target.value)}>
              <option value="">{t("Choose a report")}</option>
              {options.reports.map((r) => <option key={r.id} value={r.id}>{t(r.name)}</option>)}
            </select>
          </Field>
          <Field label={t("Dates it covers")} required hint={t("Counted from the day the email goes out")}>
            <select className="input" value={f.period} onChange={(e) => set("period", e.target.value)}>
              {options.periods.map((p) => <option key={p.id} value={p.id}>{t(p.name)}</option>)}
            </select>
          </Field>
          <Field label={t("File type")}>
            <select className="input" value={f.format} onChange={(e) => set("format", e.target.value as Schedule["format"])}>
              {FORMATS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </Field>
          <Field label={t("Send to")} required error={errors.recipients} hint={t("Separate several addresses with commas. They can read the report without signing in.")} className="span-2">
            <input className="input" type="text" inputMode="email" autoComplete="off" value={f.recipients} onChange={(e) => set("recipients", e.target.value)} />
          </Field>
          <Field label={t("Every")} required error={errors.every}>
            <input className="input" inputMode="numeric" value={f.every} onChange={(e) => set("every", e.target.value)} />
          </Field>
          <Field label={t("Unit of time")}>
            <select className="input" value={f.interval} onChange={(e) => set("interval", e.target.value as Interval)}>
              {(Object.keys(UNIT) as Interval[]).map((k) => <option key={k} value={k}>{t(UNIT[k][Number(f.every) === 1 ? 0 : 1])}</option>)}
            </select>
          </Field>
          <Field label={t("First email")} required error={errors.startDate} hint={t("Later emails go out on the same day of the week or month")} className="span-2">
            <input className="input" type="date" value={f.startDate} onChange={(e) => set("startDate", e.target.value)} />
          </Field>
          <Field label={t("Message")} hint={t("Optional. Shown above the attached report.")} className="span-2">
            <textarea className="input" rows={3} maxLength={1000} value={f.message} onChange={(e) => set("message", e.target.value)} />
          </Field>
          {schedule && (
            <label className="check span-2">
              <input type="checkbox" checked={f.isActive} onChange={(e) => set("isActive", e.target.checked)} />
              {t("Keep sending this report")}
            </label>
          )}
        </div>
      </form>
    </Drawer>
  );
}
