import { useState } from "react";
import { type Column, DataTable } from "../components/DataTable";
import { useFeedback } from "../components/feedback";
import { useSubmit } from "../components/forms";
import { OpenLink } from "../components/OpenLink";
import { Badge, Drawer, EmptyState, Field, Loadable, PageHeader, Pagination, type Tone } from "../components/ui";
import { amount, date, dateTime, isoDay } from "../lib/format";
import { type Paged, usePagedResource } from "../lib/pagination";
import { Link, setQueryParam, useLocation } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import type { ArInvoiceList } from "../lib/types";

type Status = "PENDING" | "PAID" | "RECORDED" | "FAILED" | "EXPIRED" | "UNMATCHED";
type Payment = { id: string; status: Status; amount: number; fee: number | null; phone: string; reference: string | null; lastError: string | null; createdAt: string; confirmedAt: string | null; invoiceId: string | null; invoiceNumber: string | null; customerName: string | null; receiptNumber: string | null };
type PaymentPage = Paged<Payment> & { counts: Record<string, number> };

const STATUS: Record<Status, { label: string; tone: Tone }> = {
  PENDING: { label: "Waiting for the customer", tone: "warning" },
  PAID: { label: "Paid, not in the books", tone: "negative" },
  RECORDED: { label: "Recorded", tone: "positive" },
  FAILED: { label: "Didn't go through", tone: "neutral" },
  EXPIRED: { label: "Never confirmed", tone: "neutral" },
  UNMATCHED: { label: "Needs an invoice", tone: "negative" },
};
const TABS: Array<[string, string]> = [["", "All"], ["PAID", "Not in the books"], ["UNMATCHED", "Needs an invoice"], ["PENDING", "Waiting"], ["RECORDED", "Recorded"]];

/** Mobile money payments started from invoices' pay links, and any that arrived without one. */
export function OnlinePayments() {
  const { api, can } = useSession();
  const { toast } = useFeedback();
  const { query } = useLocation();
  const status = query.get("status") ?? "";
  const list = usePagedResource<Payment>("/api/v1/online-payments", { status }, { key: "online-payments" });
  const connection = useResource<{ connected: boolean }>("/api/v1/online-payments/connection");
  const counts = (list.data as PaymentPage | undefined)?.counts ?? {};
  const [recording, setRecording] = useState<Payment | null>(null);
  const [assigning, setAssigning] = useState<Payment | null>(null);
  const [checking, setChecking] = useState("");
  const manage = can("ar:manage");

  async function check(p: Payment) {
    setChecking(p.id);
    try {
      const now = await api<{ status: Status }>(`/api/v1/online-payments/${p.id}/check`, { method: "POST", body: "{}" });
      toast(now.status === p.status ? "Paypack hasn't confirmed this payment" : STATUS[now.status].label);
      list.reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setChecking("");
    }
  }

  const columns: Column<Payment>[] = [
    { key: "when", header: "Date", className: "nowrap hide-sm", render: (p) => dateTime(p.confirmedAt ?? p.createdAt) },
    {
      key: "who", header: "Customer",
      render: (p) => (
        <>
          <span className="strong">{p.customerName ?? "Unknown"}</span>
          <span className="sub">{p.phone}{p.reference ? ` · ${p.reference}` : ""}</span>
          <span className="sub show-sm">RWF {amount(p.amount)} · {dateTime(p.confirmedAt ?? p.createdAt)}</span>
        </>
      ),
    },
    { key: "invoice", header: "Invoice", render: (p) => (p.invoiceId ? <OpenLink to={`INVOICE:${p.invoiceId}`}>{p.invoiceNumber}</OpenLink> : <span className="muted">None</span>) },
    { key: "status", header: "Status", render: (p) => <><Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>{p.receiptNumber ? <span className="sub">Receipt {p.receiptNumber}</span> : null}{p.lastError ? <span className="sub">{p.lastError}</span> : null}</> },
    { key: "fee", header: "Fee", numeric: true, className: "hide-sm", render: (p) => (p.fee == null ? "" : amount(p.fee)) },
    { key: "amount", header: "Amount (RWF)", numeric: true, render: (p) => <span className="strong">{amount(p.amount)}</span> },
    {
      key: "act", header: <span className="sr-only">Actions</span>, width: 130,
      render: (p) =>
        !manage ? null : p.status === "PAID" ? <button type="button" className="btn btn-sm" onClick={() => setRecording(p)}>Record</button>
        : p.status === "UNMATCHED" ? <button type="button" className="btn btn-sm" onClick={() => setAssigning(p)}>Choose invoice</button>
        : p.status !== "RECORDED" && p.reference ? <button type="button" className="btn btn-sm" disabled={checking === p.id} onClick={() => void check(p)}>{checking === p.id ? "Checking…" : "Check now"}</button> : null,
    },
  ];
  const done = () => { setRecording(null); setAssigning(null); list.reload(); };

  return (
    <>
      <PageHeader title="Online payments" description="Mobile money your customers sent from an invoice's pay link. Confirmed payments become customer receipts by themselves." />
      {connection.data && !connection.data.connected ? (
        <p className="notice info">Mobile money isn't connected, so invoices have no pay link. {can("setup:view") ? <Link to="/settings/online-payments">Connect it in settings</Link> : "Ask an administrator to connect it."}</p>
      ) : null}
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
              <DataTable rows={d.rows} columns={columns} rowKey={(p) => p.id} empty={<EmptyState title={status ? "Nothing here" : "No online payments yet"} body="Payments appear here when a customer uses the pay link on an invoice." />} />
            </div>
            <Pagination page={list.page} pageSize={list.pageSize} total={list.total} onPage={list.setPage} onPageSize={list.setPageSize} label="Payment pages" />
          </>
        )}
      </Loadable>
      {recording && <RecordPayment payment={recording} onClose={() => setRecording(null)} onDone={done} />}
      {assigning && <ChooseInvoice payment={assigning} onClose={() => setAssigning(null)} onDone={done} />}
    </>
  );
}

function RecordPayment({ payment, onClose, onDone }: { payment: Payment; onClose: () => void; onDone: () => void }) {
  const { api } = useSession();
  const [day, setDay] = useState((payment.confirmedAt ?? isoDay()).slice(0, 10));
  const save = useSubmit(onDone);
  const go = () => save.run(async () => {
    await api(`/api/v1/online-payments/${payment.id}/record`, { method: "POST", body: JSON.stringify({ date: day }) });
    return "Payment recorded";
  });
  return (
    <Drawer title="Record this payment" subtitle={`${payment.customerName ?? payment.phone} · RWF ${amount(payment.amount)}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={save.busy || !day} onClick={() => void go()}>{save.busy ? "Saving…" : "Record"}</button></>}>
      <p>The money arrived but the receipt couldn't be made{payment.lastError ? `: ${payment.lastError}` : "."}</p>
      <Field label="Receipt date" required error={save.error} hint="If that period is closed, choose a day in an open one">
        <input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      </Field>
    </Drawer>
  );
}

function ChooseInvoice({ payment, onClose, onDone }: { payment: Payment; onClose: () => void; onDone: () => void }) {
  const { api } = useSession();
  const [q, setQ] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const list = useResource<ArInvoiceList>(`/api/v1/ar/invoices?status=OPEN&q=${encodeURIComponent(q.trim())}&pageSize=20`);
  const save = useSubmit(onDone);
  const go = () => {
    if (!invoiceId) return save.setError("Choose an invoice");
    void save.run(async () => {
      await api(`/api/v1/online-payments/${payment.id}/assign`, { method: "POST", body: JSON.stringify({ invoiceId }) });
      return "Payment recorded";
    });
  };
  return (
    <Drawer title="Which invoice was this for?" subtitle={`RWF ${amount(payment.amount)} from ${payment.phone}`} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={save.busy} onClick={go}>{save.busy ? "Saving…" : "Record payment"}</button></>}>
      {save.error && <p className="text-negative" role="alert">{save.error}</p>}
      <Field label="Find an open invoice" hint="Customer name or invoice number"><input className="input" type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      <Loadable resource={list}>
        {(d) => d.rows.length ? (
          <div className="pay-choices" role="radiogroup" aria-label="Open invoices">
            {d.rows.map((i) => (
              <label key={i.id} className="pay-choice">
                <input type="radio" name="invoice" checked={invoiceId === i.id} onChange={() => setInvoiceId(i.id)} />
                <span className="grow"><span className="strong">{i.customerName}</span><span className="sub">{i.invoiceNumber} · {date(i.invoiceDate)}</span></span>
                <span className="num">{amount(i.outstanding, 2)}</span>
              </label>
            ))}
          </div>
        ) : <p className="muted">No open invoice matches.</p>}
      </Loadable>
      <p className="muted small">Anything over what is owed stays on the customer's account as credit.</p>
    </Drawer>
  );
}
