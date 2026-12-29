import { Plus } from "lucide-react";
import { useState } from "react";
import { useFeedback } from "../components/feedback";
import { Select } from "../components/Select";
import { Badge, EmptyState, Field, Loadable, PageHeader } from "../components/ui";
import { useCompany } from "../lib/company";
import { amount, date, isoDay } from "../lib/format";
import { navigate } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import { addDays, formatMinutes, type TimeEntry, useTimePrefs } from "../lib/time";

const STATUS = [
  { value: "", label: "All time" },
  { value: "unbilled", label: "Unbilled" },
  { value: "billed", label: "Billed" },
  { value: "nonbillable", label: "Not billable" },
];

/** Recorded time, whether it is billed and on which invoice. Entries can be changed until they are billed. */
export function TimeActivities() {
  const { api, can, userId } = useSession();
  const { currency } = useCompany();
  const { confirm, toast } = useFeedback();
  const prefs = useTimePrefs();
  const [from, setFrom] = useState(() => addDays(isoDay(), -30));
  const [to, setTo] = useState(() => addDays(isoDay(), 7));
  const [status, setStatus] = useState("");
  const q = new URLSearchParams({ from, to });
  if (status) q.set("status", status);
  const list = useResource<TimeEntry[]>(can("team:view") ? `/api/v1/team/time?${q}` : null);
  const mayChange = (t: TimeEntry) => !t.billedInvoiceId && (can("team:manage") || t.createdByErpUserId === userId);

  async function remove(t: TimeEntry) {
    const ok = await confirm({ title: "Delete this time?", body: `${formatMinutes(t.durationMinutes)} by ${t.personName} on ${date(t.activityDate)}. This can't be undone.`, confirmLabel: "Delete", danger: true });
    if (!ok) return;
    try {
      await api(`/api/v1/team/time/${t.id}`, { method: "DELETE" });
      toast("Time deleted");
      list.reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  return (
    <>
      <PageHeader
        title="Time"
        description="Time recorded by employees and contractors. Billable time waits on the customer's next invoice."
        back={{ to: "/employees", label: "Team" }}
        actions={
          <>
            <button type="button" className="btn ee-btn-outline-blue" onClick={() => navigate("/time/weekly")}>
              Weekly timesheet
            </button>
            <button type="button" className="btn btn-primary" onClick={() => navigate("/time/single")}>
              <Plus size={16} aria-hidden="true" />
              Single time activity
            </button>
          </>
        }
      />
      <div className="filter-bar no-print">
        <Field label="From">
          <input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value || addDays(isoDay(), -30))} />
        </Field>
        <Field label="To">
          <input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value || isoDay())} />
        </Field>
        <Field label="Show">
          <Select value={status} onChange={setStatus} options={STATUS} searchable={false} />
        </Field>
      </div>

      <Loadable resource={list}>
        {(rows) =>
          rows.length === 0 ? (
            <div className="panel">
              <EmptyState title="No time" body="Nothing recorded in this period. Record time with a single activity or a weekly timesheet." />
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Name</th>
                    <th>Customer</th>
                    {prefs.serviceField ? <th className="hide-sm">Service</th> : null}
                    <th className="num">Duration</th>
                    <th className="num hide-sm">Rate</th>
                    <th className="num">Amount ({currency})</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td className="nowrap">{date(t.activityDate)}</td>
                      <td>
                        {t.personName}
                        {t.notes ? <span className="sub">{t.notes}</span> : null}
                      </td>
                      <td>{t.customerName || <span className="subtle">—</span>}</td>
                      {prefs.serviceField ? <td className="hide-sm">{t.service || <span className="subtle">—</span>}</td> : null}
                      <td className="num">{formatMinutes(t.durationMinutes)}</td>
                      <td className="num hide-sm">{t.billable && t.hourlyRate != null ? amount(Number(t.hourlyRate)) : ""}</td>
                      <td className="num">{t.billable ? amount(t.amount) : ""}</td>
                      <td>
                        {t.billedInvoiceId ? (
                          <Badge tone="positive">Billed {t.invoiceNumber}</Badge>
                        ) : t.billable ? (
                          <Badge tone="warning">Unbilled</Badge>
                        ) : (
                          <Badge>Not billable</Badge>
                        )}
                      </td>
                      <td className="num nowrap">
                        {t.billedInvoiceId && can("ar:view") ? (
                          <button type="button" className="btn" onClick={() => navigate(`/invoices?view=${t.billedInvoiceId}`)}>
                            View invoice
                          </button>
                        ) : null}
                        {mayChange(t) ? (
                          <>
                            <button type="button" className="btn" onClick={() => navigate(`/time/single?id=${t.id}`)}>
                              Edit
                            </button>
                            <button type="button" className="btn" onClick={() => void remove(t)}>
                              Delete
                            </button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loadable>
    </>
  );
}
