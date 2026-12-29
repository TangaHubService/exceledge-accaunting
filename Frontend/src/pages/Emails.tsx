import { useState } from "react";
import { type Column, DataTable } from "../components/DataTable";
import { useFeedback } from "../components/feedback";
import { Badge, Drawer, EmptyState, Field, Loadable, PageHeader, Pagination, type Tone } from "../components/ui";
import { dateTime } from "../lib/format";
import { setQueryParam, useLocation } from "../lib/router";
import { type Paged, usePagedResource } from "../lib/pagination";
import { useSession } from "../lib/session";

type Email = { id: string; kind: string; title: string; recipients: string | null; status: "PENDING" | "SENT" | "FAILED" | "CANCELLED"; attempts: number; nextAttemptAt: string; lastError: string | null; sentAt: string | null; createdAt: string };
type EmailPage = Paged<Email> & { counts: Record<string, number> };

const STATUS: Record<Email["status"], { label: string; tone: Tone }> = { PENDING: { label: "Waiting", tone: "warning" }, SENT: { label: "Sent", tone: "positive" }, FAILED: { label: "Not sent", tone: "negative" }, CANCELLED: { label: "Stopped", tone: "neutral" } };
const TABS: Array<[string, string]> = [["", "All"], ["FAILED", "Not sent"], ["PENDING", "Waiting"], ["SENT", "Sent"]];

/** Emails the system sends by itself, such as recurring invoices and scheduled reports. */
export function Emails() {
  const { api, can } = useSession();
  const { toast } = useFeedback();
  const { query } = useLocation();
  const status = query.get("status") ?? "";
  const list = usePagedResource<Email>("/api/v1/emails", { status }, { key: "emails" });
  const counts = (list.data as EmailPage | undefined)?.counts ?? {};
  const [again, setAgain] = useState<Email | null>(null);
  const [to, setTo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function resend() {
    if (!to.trim()) return setError("Enter an email address");
    setBusy(true);
    setError("");
    try {
      await api(`/api/v1/emails/${again!.id}/resend`, { method: "POST", body: JSON.stringify({ to: to.trim() }) });
      toast(`${again!.title} is waiting to be sent`);
      setAgain(null);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<Email>[] = [
    { key: "when", header: "Date", className: "nowrap hide-sm", render: (e) => dateTime(e.sentAt ?? e.createdAt) },
    { key: "what", header: "What", render: (e) => <><span className="strong">{e.title}</span><span className="sub show-sm">{[e.recipients, dateTime(e.sentAt ?? e.createdAt)].filter(Boolean).join(" · ")}</span></> },
    { key: "to", header: "To", className: "hide-sm", render: (e) => e.recipients ?? <span className="muted">Customer's address</span> },
    {
      key: "status",
      header: "Status",
      render: (e) => (
        <>
          <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
          {e.lastError ? <span className="sub">{e.lastError}</span> : null}
          {e.status === "PENDING" && e.attempts ? <span className="sub">Tries again {dateTime(e.nextAttemptAt)}</span> : null}
        </>
      ),
    },
    {
      key: "act",
      header: <span className="sr-only">Actions</span>,
      width: 120,
      render: (e) =>
        e.status === "FAILED" && can("ar:manage") ? (
          <button type="button" className="btn btn-sm" onClick={() => (setAgain(e), setTo(e.recipients ?? ""), setError(""))}>
            Send again
          </button>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader title="Emails sent" description="Emails the system sends by itself, such as recurring invoices and scheduled reports. Emails you send from a page are on the customer's activity." />
      <div className="tabs list-tabs" role="tablist" aria-label="Status">
        {TABS.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={status === value} className={`tab ${status === value ? "on" : ""}`} onClick={() => setQueryParam("status", value || null)}>
            {label}
            {value && counts[value] ? <span className="cust-tab-count">{counts[value]}</span> : null}
          </button>
        ))}
      </div>
      <Loadable resource={list}>
        {(d) => (
          <>
            <div className="table-wrap">
              <DataTable rows={d.rows} columns={columns} rowKey={(e) => e.id} empty={<EmptyState title={status === "FAILED" ? "Every email went out" : "No emails yet"} body="Emails appear here when a recurring invoice or a scheduled report sends one." />} />
            </div>
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} onPage={list.setPage} onPageSize={list.setPageSize} label="Email pages" />
          </>
        )}
      </Loadable>
      {again ? (
        <Drawer
          title={`Send ${again.title} again`}
          subtitle={again.lastError ?? undefined}
          onClose={() => setAgain(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setAgain(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void resend()}>{busy ? "Saving…" : "Send again"}</button>
            </>
          }
        >
          <Field label="Email address" required error={error}>
            <input className="input" type="email" autoFocus value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </Drawer>
      ) : null}
    </>
  );
}
