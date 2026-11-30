import { Clock, HelpCircle, Settings, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { navigate, useLocation } from "../../lib/router";
import { useResource, useSession } from "../../lib/session";
import { defaultRate, formatMinutes, minutesBetween, parseDuration, personKey, personPayload, type TimeEntry, useBillingRates, usePeople, useServices, useTimePrefs } from "../../lib/time";
import { useProjects } from "../../lib/projects";
import { rwf, useCustomers } from "../../lib/txn";
import { useFeedback } from "../feedback";

const today = () => new Date().toISOString().slice(0, 10);

/** One time entry. Opened with ?id=<entry> it edits that entry, until it is billed. */
export function SingleTimeActivity() {
  const { toast } = useFeedback();
  const { api } = useSession();
  const { query } = useLocation();
  const editId = query.get("id");
  const existing = useResource<TimeEntry>(editId ? `/api/v1/team/time/${encodeURIComponent(editId)}` : null);
  const prefs = useTimePrefs();
  const people = usePeople();
  const services = useServices();
  const rates = useBillingRates();
  const { customers } = useCustomers();
  const projects = useProjects();

  const [person, setPerson] = useState("");
  const [customer, setCustomer] = useState("");
  const [project, setProject] = useState("");
  const [service, setService] = useState("");
  const [billable, setBillable] = useState(false);
  const [rate, setRate] = useState("");
  const [setTimes, setSetTimes] = useState(false);
  const [date, setDate] = useState(today);
  const [duration, setDuration] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [breakTime, setBreakTime] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const loaded = existing.data;
  useEffect(() => {
    if (!loaded) return;
    setPerson(personKey(loaded));
    setCustomer(loaded.customerId ?? "");
    setProject(loaded.projectId ?? "");
    setService(loaded.itemId ?? "");
    setBillable(loaded.billable);
    setRate(loaded.hourlyRate == null ? "" : String(Number(loaded.hourlyRate)));
    setDate(loaded.activityDate.slice(0, 10));
    setSetTimes(Boolean(loaded.startTime));
    setStart(loaded.startTime ?? "");
    setEnd(loaded.endTime ?? "");
    setBreakTime(loaded.breakMinutes ? formatMinutes(loaded.breakMinutes) : "");
    setDuration(formatMinutes(loaded.durationMinutes));
    setNotes(loaded.notes ?? "");
  }, [loaded]);

  const customerProjects = useMemo(() => projects.filter((p) => !customer || p.customerId === customer), [projects, customer]);
  const suggested = defaultRate(rates, services, customer, service);
  const minutes = setTimes ? minutesBetween(start, end, parseDuration(breakTime)) : parseDuration(duration);
  const effectiveRate = rate.trim() ? Number(rate) : suggested;
  const locked = Boolean(loaded?.billedInvoiceId);

  function close() {
    navigate("/time");
  }

  function pickProject(id: string) {
    setProject(id);
    const owner = projects.find((p) => p.id === id)?.customerId;
    if (owner) setCustomer(owner);
  }

  async function save(andNew: boolean) {
    if (!person) return toast("Choose who did the work", { error: true });
    if (!minutes) return toast(setTimes ? "Enter a start and end time, with the end after the start" : "Enter the duration as hh:mm", { error: true });
    if (billable && !customer) return toast("Choose the customer billable time is for", { error: true });
    if (rate.trim() && !(Number(rate) >= 0)) return toast("Enter the rate as a number", { error: true });
    const body = {
      ...personPayload(person),
      customerId: customer || null,
      projectId: project || null,
      itemId: prefs.serviceField ? service || null : null,
      billable: prefs.billable && billable,
      hourlyRate: prefs.billable && billable && rate.trim() ? Number(rate) : null,
      date,
      ...(setTimes ? { startTime: start, endTime: end, breakMinutes: parseDuration(breakTime) } : { durationMinutes: minutes }),
      notes,
    };
    setBusy(true);
    try {
      await api(editId ? `/api/v1/team/time/${encodeURIComponent(editId)}` : "/api/v1/team/time", { method: editId ? "PUT" : "POST", body: JSON.stringify(body) });
    } catch (error) {
      setBusy(false);
      return toast((error as Error).message, { error: true });
    }
    setBusy(false);
    toast(editId ? "Time activity updated" : andNew ? "Time activity saved — ready for another" : "Time activity saved");
    if (andNew && !editId) {
      setService("");
      setBillable(false);
      setRate("");
      setDuration("");
      setStart("");
      setEnd("");
      setBreakTime("");
      setNotes("");
      return;
    }
    close();
  }

  return (
    <div className="ee-time-page">
      <header className="ee-time-top">
        <div className="ee-time-brand">
          <img src="/logo.jpeg" alt="" width={28} height={28} />
          <span>Excel Edge ERP</span>
          <span className="ee-time-sep" />
          <span className="ee-time-title-icon" aria-hidden="true">
            <Clock size={18} strokeWidth={1.5} />
          </span>
          <div>
            <strong>{editId ? "Edit time activity" : "Single time activity"}</strong>
            <div className="ee-time-sub">Single day entry</div>
          </div>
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

      <div className="ee-time-body">
        {editId && existing.loading ? <p className="muted">Loading…</p> : null}
        {editId && existing.error ? <p className="notice error">{existing.error}</p> : null}
        {locked ? <p className="notice">This time is billed on invoice {loaded?.invoiceNumber}. Take it off that invoice or void the invoice to change it.</p> : null}
        <form
          className="ee-time-card"
          onSubmit={(e) => {
            e.preventDefault();
            void save(false);
          }}
        >
          <fieldset disabled={locked || busy} style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="ee-time-cols">
              <div className="ee-time-col">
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
                <label className="field">
                  <span>Customer</span>
                  <select className="input" value={customer} onChange={(e) => { setCustomer(e.target.value); setProject(""); }}>
                    <option value="">Choose customer</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </label>
                {customerProjects.length ? (
                  <label className="field">
                    <span>Project</span>
                    <select className="input" value={project} onChange={(e) => pickProject(e.target.value)}>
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
                    <select className="input" value={service} onChange={(e) => setService(e.target.value)}>
                      <option value="">{services.length ? "Select service" : "No services in Products and services"}</option>
                      {services.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {prefs.billable ? (
                  <>
                    <label className="ee-time-check">
                      <input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} />
                      <span>Billable (per hour)</span>
                      <HelpCircle size={14} strokeWidth={1.5} className="ee-time-help" aria-hidden="true">
                        <title>Billable time waits for this customer's next invoice</title>
                      </HelpCircle>
                    </label>
                    {billable ? (
                      <label className="field">
                        <span>Hourly rate</span>
                        <input className="input" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={suggested != null ? String(suggested) : "Rate"} />
                        <small className="muted">{rate.trim() ? "Typed rate" : suggested != null ? "Customer's rate, else the service's price" : "Enter a rate, or choose a service with a price"}</small>
                      </label>
                    ) : null}
                  </>
                ) : null}
              </div>

              <div className="ee-time-col">
                <label className="ee-time-toggle">
                  <span>Set start and end time</span>
                  <button type="button" role="switch" aria-checked={setTimes} className={`ee-switch ${setTimes ? "on" : ""}`} onClick={() => setSetTimes((v) => !v)}>
                    <span className="ee-switch-knob" />
                  </button>
                </label>
                <label className="field">
                  <span>Date</span>
                  <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </label>
                {setTimes ? (
                  <>
                    <label className="field">
                      <span>Start time</span>
                      <input className="input" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>End time</span>
                      <input className="input" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>Break (hh:mm)</span>
                      <input className="input" value={breakTime} onChange={(e) => setBreakTime(e.target.value)} placeholder="0:00" />
                    </label>
                    <p className="muted small">Duration: {formatMinutes(minutes)}</p>
                  </>
                ) : (
                  <label className="field">
                    <span>Duration (hh:mm)</span>
                    <input className="input" value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="hh:mm" />
                  </label>
                )}
                <label className="field">
                  <span>Notes</span>
                  <textarea className="input ee-time-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={5} maxLength={2000} />
                </label>
                {prefs.billable && billable && effectiveRate ? <p className="muted small">Billable amount: {rwf(Math.round(effectiveRate * minutes / 0.6) / 100)}</p> : null}
              </div>
            </div>
          </fieldset>
        </form>
      </div>

      <footer className="ee-time-foot">
        <button type="button" className="btn ee-btn-outline-blue" onClick={close}>
          Cancel
        </button>
        <div className="ee-time-foot-right">
          <button type="button" className="btn ee-btn-outline-blue" disabled={locked || busy} onClick={() => save(false)}>
            {busy ? "Saving…" : "Save"}
          </button>
          {!editId ? (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save(true)}>
              Save and new
            </button>
          ) : null}
        </div>
      </footer>
    </div>
  );
}
