import { ChevronLeft, ChevronRight, Clock, Settings, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { navigate } from "../../lib/router";
import { useSession } from "../../lib/session";
import { useProjects } from "../../lib/projects";
import {
  addDays,
  defaultRate,
  formatMinutes,
  parseDuration,
  personPayload,
  type TimeEntry,
  useBillingRates,
  usePeople,
  useServices,
  useTimePrefs,
  weekDays,
  weekLabel,
  weekStartOf,
} from "../../lib/time";
import { rwf, useCustomers } from "../../lib/txn";
import { useFeedback } from "../feedback";

type Row = {
  id: string;
  customer: string;
  project: string;
  service: string;
  billable: boolean;
  rate: string;
  notes: string;
  /** Duration typed per day, keyed by yyyy-mm-dd offset within the week (0–6) */
  hours: string[];
};

const emptyRow = (): Row => ({ id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, customer: "", project: "", service: "", billable: false, rate: "", notes: "", hours: Array(7).fill("") });
const today = () => new Date().toISOString().slice(0, 10);

export function WeeklyTimesheet() {
  const { toast } = useFeedback();
  const { api } = useSession();
  const prefs = useTimePrefs();
  const people = usePeople();
  const services = useServices();
  const rates = useBillingRates();
  const { customers } = useCustomers();
  const projects = useProjects();
  const [person, setPerson] = useState("");
  // A day inside the week shown; the week runs from the first day of the work week in Time settings.
  const [anchor, setAnchor] = useState(today);
  const weekStart = weekStartOf(anchor, prefs.firstDayIndex);
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(), emptyRow(), emptyRow()]);
  const [busy, setBusy] = useState(false);

  const days = useMemo(() => weekDays(weekStart), [weekStart]);

  function close() {
    navigate("/time");
  }

  const updateRow = (id: string, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const setHour = (id: string, i: number, value: string) => setRows((list) => list.map((r) => (r.id === id ? { ...r, hours: r.hours.map((h, j) => (j === i ? value : h)) } : r)));
  const rowMinutes = (row: Row) => row.hours.reduce((sum, h) => sum + parseDuration(h), 0);
  const dayMinutes = (i: number) => rows.reduce((sum, r) => sum + parseDuration(r.hours[i] ?? ""), 0);
  const rowRate = (row: Row) => (row.rate.trim() ? Number(row.rate) : defaultRate(rates, services, row.customer, row.service) ?? 0);
  const rowAmount = (row: Row) => (prefs.billable && row.billable ? Math.round((rowRate(row) * rowMinutes(row)) / 0.6) / 100 : 0);
  const grandMinutes = rows.reduce((sum, r) => sum + rowMinutes(r), 0);
  const grandAmount = rows.reduce((sum, r) => sum + rowAmount(r), 0);

  /** Fills the grid from the person's entries in the week before, one row per customer, project, service and rate. */
  async function copyLast() {
    if (!person) return toast("Choose who did the work first", { error: true });
    const who = personPayload(person);
    const from = addDays(weekStart, -7);
    const params = new URLSearchParams({ from, to: addDays(weekStart, -1), ...(who.employeeId ? { employeeId: who.employeeId } : { supplierId: who.supplierId! }) });
    try {
      const entries = await api<TimeEntry[]>(`/api/v1/team/time?${params}`);
      if (!entries.length) return toast("No time was recorded for this person last week");
      const grouped = new Map<string, Row>();
      for (const e of entries) {
        const key = [e.customerId, e.projectId, e.itemId, e.billable, e.hourlyRate, e.notes].join("|");
        const row = grouped.get(key) ?? { ...emptyRow(), customer: e.customerId ?? "", project: e.projectId ?? "", service: e.itemId ?? "", billable: e.billable && prefs.billable, rate: e.hourlyRate == null ? "" : String(Number(e.hourlyRate)), notes: e.notes ?? "" };
        const i = Math.round((Date.parse(e.activityDate.slice(0, 10)) - Date.parse(from)) / 86_400_000);
        if (i >= 0 && i < 7) row.hours[i] = formatMinutes(parseDuration(row.hours[i]) + e.durationMinutes);
        grouped.set(key, row);
      }
      setRows([...grouped.values()]);
      toast(`Copied ${entries.length} ${entries.length === 1 ? "entry" : "entries"} from last week — check them, then save`);
    } catch (error) {
      toast((error as Error).message, { error: true });
    }
  }

  async function save(andNew: boolean) {
    if (!person) return toast("Choose who did the work", { error: true });
    const filled = rows.filter((r) => rowMinutes(r) > 0);
    if (!filled.length) return toast("Enter some time on at least one day", { error: true });
    if (filled.some((r) => r.hours.some((h) => h.trim() && !parseDuration(h)))) return toast("Enter time as hh:mm or hours, like 1:30 or 1.5", { error: true });
    if (filled.some((r) => r.billable && !r.customer)) return toast("Choose the customer for each billable line", { error: true });
    setBusy(true);
    try {
      await api("/api/v1/team/time/weekly", {
        method: "POST",
        body: JSON.stringify({
          ...personPayload(person),
          weekStart,
          rows: filled.map((r) => ({
            customerId: r.customer || null,
            projectId: r.project || null,
            itemId: prefs.serviceField ? r.service || null : null,
            billable: prefs.billable && r.billable,
            hourlyRate: prefs.billable && r.billable && r.rate.trim() ? Number(r.rate) : null,
            notes: r.notes,
            days: days.map((d, i) => ({ date: d.date, durationMinutes: parseDuration(r.hours[i] ?? "") })),
          })),
        }),
      });
    } catch (error) {
      setBusy(false);
      return toast((error as Error).message, { error: true });
    }
    setBusy(false);
    toast(andNew ? "Timesheet saved — ready for another" : "Timesheet saved");
    if (andNew) return setRows([emptyRow(), emptyRow(), emptyRow()]);
    close();
  }

  return (
    <div className="ee-time-page ee-weekly-page">
      <header className="ee-time-top">
        <div className="ee-time-brand">
          <img src="/logo.jpeg" alt="" width={28} height={28} />
          <span>Excel Edge ERP</span>
          <span className="ee-time-sep" />
          <span className="ee-time-title-icon" aria-hidden="true">
            <Clock size={18} strokeWidth={1.5} />
          </span>
          <strong>Weekly timesheet</strong>
        </div>
        <div className="ee-time-top-actions">
          <button type="button" className="ee-icon-btn" aria-label="Time settings" title="Time settings" onClick={() => navigate("/settings/time")}>
            <Settings size={18} strokeWidth={1.5} />
          </button>
          <span className="ee-time-sep" />
          <button type="button" className="ee-icon-btn" aria-label="Close" onClick={close}>
            <X size={20} strokeWidth={1.5} />
          </button>
        </div>
      </header>

      <div className="ee-weekly-body">
        <div className="ee-weekly-controls">
          <label className="field">
            <span>Name</span>
            <select className="input" value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">Choose name</option>
              {["Employees", "Contractors"].map((group) => (
                <optgroup key={group} label={group}>
                  {people.filter((p) => p.group === group).map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Week</span>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button type="button" className="ee-icon-btn" aria-label="Previous week" onClick={() => setAnchor((d) => addDays(d, -7))}>
                <ChevronLeft size={16} />
              </button>
              <strong style={{ minWidth: 170, textAlign: "center" }}>{weekLabel(weekStart)}</strong>
              <button type="button" className="ee-icon-btn" aria-label="Next week" onClick={() => setAnchor((d) => addDays(d, 7))}>
                <ChevronRight size={16} />
              </button>
            </div>
            <small className="muted">Weeks start on {prefs.firstDay}</small>
          </div>
        </div>

        <div className="ee-weekly-grid" role="table" aria-label="Weekly timesheet">
          <div className="ee-weekly-head" role="row">
            <div className="ee-weekly-job-head">Job Details</div>
            <div className="ee-weekly-days-head">
              {days.map((d, i) => (
                <div key={d.key} className="ee-weekly-day-head">
                  <span>{d.label}</span>
                  <span className="ee-weekly-day-sum">{formatMinutes(dayMinutes(i))}</span>
                </div>
              ))}
            </div>
            <div className="ee-weekly-sum-head">
              <span>Total</span>
              <span className="ee-weekly-day-sum">{formatMinutes(grandMinutes)}</span>
            </div>
            <div className="ee-weekly-sum-head">
              <span>Billable</span>
              <span className="ee-weekly-day-sum">{prefs.billable ? rwf(grandAmount) : "—"}</span>
            </div>
            <div className="ee-weekly-trash-col" />
          </div>

          {rows.map((row) => {
            const suggested = defaultRate(rates, services, row.customer, row.service);
            const customerProjects = projects.filter((p) => !row.customer || p.customerId === row.customer);
            return (
              <div key={row.id} className="ee-weekly-row" role="row">
                <div className="ee-weekly-job">
                  <label className="field">
                    <span>Customer</span>
                    <select className="input" value={row.customer} onChange={(e) => updateRow(row.id, { customer: e.target.value, project: "" })}>
                      <option value="">Choose customer</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                  </label>
                  {customerProjects.length ? (
                    <label className="field">
                      <span>Project</span>
                      <select
                        className="input"
                        value={row.project}
                        onChange={(e) => {
                          const owner = projects.find((p) => p.id === e.target.value)?.customerId;
                          updateRow(row.id, { project: e.target.value, ...(owner ? { customer: owner } : {}) });
                        }}
                      >
                        <option value="">No project</option>
                        {customerProjects.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {prefs.serviceField ? (
                    <label className="field">
                      <span>Service</span>
                      <select className="input" value={row.service} onChange={(e) => updateRow(row.id, { service: e.target.value })}>
                        <option value="">Select service</option>
                        {services.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {prefs.billable ? (
                    <>
                      <label className="ee-time-check">
                        <input type="checkbox" checked={row.billable} onChange={(e) => updateRow(row.id, { billable: e.target.checked })} />
                        <span>Billable (per hour)</span>
                      </label>
                      {row.billable ? (
                        <label className="field">
                          <span>Hourly rate</span>
                          <input className="input" inputMode="decimal" value={row.rate} onChange={(e) => updateRow(row.id, { rate: e.target.value })} placeholder={suggested != null ? String(suggested) : "Rate"} />
                        </label>
                      ) : null}
                    </>
                  ) : null}
                </div>

                <div className="ee-weekly-hours">
                  <div className="ee-weekly-hour-inputs">
                    {days.map((d, i) => (
                      <input key={d.key} className="input ee-weekly-hour" value={row.hours[i] ?? ""} onChange={(e) => setHour(row.id, i, e.target.value)} placeholder="hh:mm" aria-label={`${d.label} hours`} />
                    ))}
                  </div>
                  <textarea className="input ee-weekly-notes" value={row.notes} onChange={(e) => updateRow(row.id, { notes: e.target.value })} placeholder="Notes" rows={2} maxLength={2000} />
                </div>

                <div className="ee-weekly-row-total">{formatMinutes(rowMinutes(row))}</div>
                <div className="ee-weekly-row-bill">{prefs.billable && row.billable ? rwf(rowAmount(row)) : "—"}</div>
                <button type="button" className="ee-icon-btn ee-weekly-trash" aria-label="Delete line" onClick={() => setRows((list) => (list.length > 1 ? list.filter((r) => r.id !== row.id) : [emptyRow()]))}>
                  <Trash2 size={16} strokeWidth={1.5} />
                </button>
              </div>
            );
          })}
        </div>

        <div className="ee-weekly-line-actions">
          <button type="button" className="btn ee-btn-outline-blue" onClick={() => setRows((list) => [...list, emptyRow()])}>
            + Add more lines
          </button>
          <button type="button" className="btn ee-btn-outline-blue" onClick={() => setRows([emptyRow()])}>
            Clear all lines
          </button>
        </div>
      </div>

      <footer className="ee-time-foot ee-weekly-foot">
        <button type="button" className="btn ee-btn-outline-blue" onClick={close}>
          Cancel
        </button>
        <button type="button" className="ee-link-btn" onClick={() => void copyLast()}>
          Copy last timesheet
        </button>
        <div className="ee-time-foot-right">
          <button type="button" className="btn ee-btn-outline-blue" disabled={busy || !prefs.loaded} onClick={() => save(false)}>
            {busy ? "Saving…" : "Save"}
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !prefs.loaded} onClick={() => save(true)}>
            Save and new
          </button>
        </div>
      </footer>
    </div>
  );
}
