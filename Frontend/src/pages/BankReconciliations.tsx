import { Check, Lock, Plus, Printer } from "lucide-react";
import { type CSSProperties, type FormEvent, type ReactNode, useState } from "react";
import { AttachmentsPanel } from "../components/AttachmentsPanel";
import { StartReconciliationForm, useConfirmAction } from "../components/BankingForms";
import { MatchWorkspace } from "../components/MatchWorkspace";
import { type Column, DataTable } from "../components/DataTable";
import { Footer, FormError, MoneyInput, parseAmount, useSubmit } from "../components/forms";
import { Badge, Drawer, EmptyState, Field, Figure, Loadable, Menu, PageHeader } from "../components/ui";
import { ACCOUNT_KIND_LABELS, LINE_KIND_LABELS, RECON_STATUS } from "../lib/banking";
import { useCompany } from "../lib/company";
import { amount, date, dateTime, plural } from "../lib/format";
import { useUserNames } from "../lib/people";
import { Link, navigate } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import type { Reconciliation, ReconciliationOverview } from "../lib/types";

const signed = (n: number) => amount(n, n % 1 ? 2 : 0);

/* ── Overview & Setup ──────────────────────────────────── */

export function BankReconciliations() {
  const { can } = useSession();
  const { currency } = useCompany();
  const overview = useResource<ReconciliationOverview>("/api/v1/banking/reconciliations");
  /** Which account to start on; "" lets the form ask, null means the form is closed. */
  const [starting, setStarting] = useState<string | null>(null);
  const manage = can("bank:manage");

  const history: Column<ReconciliationOverview["history"][number]>[] = [
    { key: "number", header: "Reconciliation", className: "nowrap", render: (r) => r.number, sortValue: (r) => r.number },
    { key: "account", header: "Account", render: (r) => r.accountName, sortValue: (r) => r.accountName },
    { key: "date", header: "Statement date", className: "nowrap", render: (r) => date(r.statementDate), sortValue: (r) => r.statementDate },
    { key: "statement", header: `Statement (${currency})`, numeric: true, className: "hide-sm", render: (r) => amount(r.statementBalance) },
    { key: "book", header: "Books", numeric: true, className: "hide-md", render: (r) => (r.bookBalance === null ? "—" : amount(r.bookBalance)) },
    { key: "outstanding", header: "Outstanding", numeric: true, className: "hide-md", render: (r) => (r.outstandingCount === null ? "—" : r.outstandingCount) },
    { key: "status", header: "Status", render: (r) => <Badge tone={RECON_STATUS[r.status].tone}>{RECON_STATUS[r.status].label}</Badge> },
  ];

  return (
    <>
      <PageHeader
        title="Reconcile"
        description="Agree your books to the bank or mobile money statement, one account at a time."
        actions={
          manage && (
            <button type="button" className="btn btn-primary" onClick={() => setStarting("")}>
              <Plus size={16} aria-hidden="true" /> New reconciliation
            </button>
          )
        }
      />
      {starting !== null && <StartReconciliationForm accountId={starting || undefined} onClose={() => setStarting(null)} />}
      <Loadable resource={overview}>
        {(o) => (
          <>
            <div className="table-wrap" style={{ marginBottom: 32 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th className="num">Books ({currency})</th>
                    <th className="hide-sm">Latest statement line</th>
                    <th className="num hide-md">To match</th>
                    <th className="hide-sm">Reconciled to</th>
                    <th style={{ width: 170 }} />
                  </tr>
                </thead>
                <tbody>
                  {o.accounts.map((a) => (
                    <tr key={a.id} className={a.isActive ? undefined : "row-inactive"}>
                      <td>
                        <Link to={`/banking/accounts/${a.id}`} style={{ color: "inherit", fontWeight: 600 }}>
                          {a.name}
                        </Link>
                        <span className="sub">{[ACCOUNT_KIND_LABELS[a.kind], a.bankName, a.accountNumber].filter(Boolean).join(" · ")}</span>
                      </td>
                      <td className="num">{amount(a.bookBalance)}</td>
                      <td className="hide-sm">
                        {a.lastStatementDate ? date(a.lastStatementDate) : <span className="muted">No statement imported</span>}
                        {a.lastStatementBalance !== null && <span className="sub">Balance {amount(a.lastStatementBalance)}</span>}
                      </td>
                      <td className={`num hide-md ${a.unmatchedLines ? "text-warning" : "muted"}`}>{a.unmatchedLines}</td>
                      <td className="hide-sm">{a.lastReconciledTo ? date(a.lastReconciledTo) : <span className="muted">Not yet</span>}</td>
                      <td className="num">
                        {a.openReconciliation ? (
                          <Link to={`/banking/reconciliation/${a.openReconciliation.id}`} className="btn btn-sm btn-primary">
                            Continue {a.openReconciliation.number}
                          </Link>
                        ) : (
                          can("bank:manage") &&
                          a.isActive && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setStarting(a.id)}
                            >
                              Reconcile
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <section className="section">
              <div className="section-head">
                <h2 className="section-title">Reconciliation history</h2>
              </div>
              <DataTable
                columns={history}
                rows={o.history}
                rowKey={(r) => r.id}
                onRowClick={(r) => navigate(`/banking/reconciliation/${r.id}`)}
                empty={<EmptyState title="No reconciliations yet" body="Completed and in-progress reconciliations are listed here with their sign-offs." />}
              />
            </section>
          </>
        )}
      </Loadable>
    </>
  );
}

/* ── Workspace ─────────────────────────────────────────── */

function EditStatementForm({ rec, onClose, onSaved }: { rec: Reconciliation; onClose: () => void; onSaved: () => void }) {
  const { api } = useSession();
  const [balance, setBalance] = useState(signed(rec.statementBalance));
  const [notes, setNotes] = useState(rec.notes ?? "");
  const { busy, error, run } = useSubmit(onSaved);

  function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseAmount(balance);
    if (!Number.isFinite(n)) return;
    void run(async () => {
      await api(`/api/v1/banking/reconciliations/${rec.id}`, { method: "PATCH", body: JSON.stringify({ statementBalance: n, notes }) });
      return `${rec.number} updated`;
    });
  }

  return (
    <Drawer title={`Edit ${rec.number}`} subtitle={`Statement to ${date(rec.statementDate)}`} onClose={onClose} footer={<Footer onCancel={onClose} busy={busy} label="Save" formId="edit-rec-form" />}>
      <form id="edit-rec-form" onSubmit={submit}>
        <FormError message={error} />
        <div className="form-grid">
          <Field label={`Closing balance on the statement (${rec.currency})`} required className="span-2">
            <MoneyInput value={balance} onChange={setBalance} required />
          </Field>
          <Field label="Notes" className="span-2">
            <textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </form>
    </Drawer>
  );
}

function Checks({ rec }: { rec: Reconciliation }) {
  const items: Array<[boolean, string, string]> = [
    [rec.checks.itemsChecked, "Statement imported or entries ticked as cleared", "Import the bank statement, or tick the entries that have cleared"],
    [rec.checks.allLinesAccounted, "Every statement line matched or recorded", `${plural(rec.unrecorded.length, "line")} still to match or record`],
    [rec.checks.differenceZero, "Difference is zero", `Out by ${amount(rec.summary.difference, 2)}`],
    [rec.checks.periodOpen, "Accounting period is open", "Open the period for the statement date to record adjustments"],
  ];
  return (
    <ul className="checklist">
      {items.map(([ok, good, bad]) => (
        <li key={good}>
          <span className={`tick ${ok ? "done" : "review"}`}>{ok && <Check size={12} aria-hidden="true" />}</span>
          <span className={ok ? undefined : "text-warning"}>{ok ? good : bad}</span>
          <span />
        </li>
      ))}
    </ul>
  );
}

function ReportRow({ label, value, sub, strong }: { label: ReactNode; value: number | null; sub?: boolean; strong?: boolean }) {
  return (
    <tr className={strong ? "subtotal" : undefined}>
      <td style={sub ? { paddingLeft: 28 } : undefined}>{label}</td>
      <td className="num">{value === null ? "" : signed(value)}</td>
    </tr>
  );
}

function ReconciliationReport({ rec }: { rec: Reconciliation }) {
  const who = useUserNames();
  const { name } = useCompany();
  const s = rec.summary;
  const deposits = rec.outstanding.filter((o) => o.amount > 0);
  const payments = rec.outstanding.filter((o) => o.amount < 0);
  const list = (title: string, rows: Reconciliation["outstanding"], total: number) =>
    rows.length > 0 && (
      <>
        <h3 className="report-subtitle">{title}</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Details</th>
              <th className="hide-sm">Cheque / ref</th>
              <th className="num hide-sm">Days</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td className="nowrap">{date(o.date)}</td>
                <td>
                  {o.description || o.journalNumber}
                  <span className="sub">{[o.partyName, o.documentNumber ?? o.journalNumber].filter(Boolean).join(" · ")}</span>
                </td>
                <td className="hide-sm">{o.chequeNumber ?? o.reference ?? ""}</td>
                <td className={`num hide-sm ${o.daysOutstanding > 90 ? "text-negative" : o.daysOutstanding > 30 ? "text-warning" : ""}`}>{o.daysOutstanding}</td>
                <td className="num">{signed(Math.abs(o.amount))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>Total</td>
              <td className="num">{signed(total)}</td>
            </tr>
          </tfoot>
        </table>
      </>
    );

  return (
    <div className="report">
      <div className="report-head">
        <div className="company">{name}</div>
        <div className="title">Bank reconciliation statement</div>
        <div className="period">
          {[rec.accountName, rec.bankName, rec.accountNumber].filter(Boolean).join(" · ")} · as at {date(rec.statementDate)} · {rec.currency}
        </div>
      </div>
      <table className="table">
        <tbody>
          <ReportRow label={`Balance per bank statement at ${date(rec.statementDate)}`} value={s.statementBalance} />
          <ReportRow label="Add: deposits in transit" value={s.depositsInTransit} sub />
          <ReportRow label="Less: outstanding payments" value={-s.outstandingPayments} sub />
          <ReportRow label="Adjusted bank balance" value={s.adjustedBankBalance} strong />
          <tr>
            <td colSpan={2} style={{ border: 0, height: 10 }} />
          </tr>
          <ReportRow label={`Balance per books (${rec.glAccountCode} ${rec.glAccountName})`} value={s.bookBalance} />
          <ReportRow label="Less: bank charges not yet recorded" value={-s.bankCharges} sub />
          <ReportRow label="Add: interest not yet recorded" value={s.interestIncome} sub />
          {s.otherAdjustments !== 0 && <ReportRow label="Other statement items not yet recorded" value={s.otherAdjustments} sub />}
          <ReportRow label="Adjusted book balance" value={s.adjustedBookBalance} strong />
        </tbody>
        <tfoot>
          <tr>
            <td>Difference</td>
            <td className={`num ${Math.abs(s.difference) < 0.005 ? "" : "text-negative"}`}>{signed(s.difference)}</td>
          </tr>
        </tfoot>
      </table>

      {list("Deposits in transit", deposits, s.depositsInTransit)}
      {list("Outstanding payments", payments, s.outstandingPayments)}
      {rec.unrecorded.length > 0 && (
        <>
          <h3 className="report-subtitle">On the statement, not yet in the books</h3>
          <table className="table">
            <tbody>
              {rec.unrecorded.map((u) => (
                <tr key={u.id}>
                  <td className="nowrap">{date(u.date)}</td>
                  <td>
                    {u.description}
                    <span className="sub">{LINE_KIND_LABELS[u.kind]}</span>
                  </td>
                  <td className="num">{signed(u.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <dl className="report-summary">
        <div>
          <dt>Period</dt>
          <dd>
            {date(rec.periodStart)} – {date(rec.statementDate)}
            <span className="sub">Starts after the last completed reconciliation, or on the account's reconcile-from date</span>
          </dd>
        </div>
        <div>
          <dt>Book entries cleared</dt>
          <dd>{rec.clearedEntryCount}</dd>
        </div>
        <div>
          <dt>Statement lines</dt>
          <dd>{rec.statementLineCount}</dd>
        </div>
      </dl>
      <div className="signoff">
        {(
          [
            ["Prepared", rec.preparedBy, rec.preparedAt],
            ["Reviewed", rec.reviewedBy, rec.reviewedAt],
            ["Approved", rec.approvedBy, rec.approvedAt],
            ["Completed", rec.completedBy, rec.completedAt],
          ] as Array<[string, number | null, string | null]>
        ).map(([label, user, at]) => (
          <div key={label}>
            <div className="muted small">{label}</div>
            <div>{at ? who(user) : "—"}</div>
            <div className="muted small">{at ? dateTime(at) : ""}</div>
          </div>
        ))}
      </div>
      {rec.notes && <p className="report-foot">Notes: {rec.notes}</p>}
    </div>
  );
}

export function BankReconciliationDetail({ id }: { id: string }) {
  const { can, api } = useSession();
  const recRes = useResource<Reconciliation>(`/api/v1/banking/reconciliations/${id}`);
  const rec = recRes.data;
  const live = rec && rec.status !== "COMPLETED";
  const [matchVersion, setMatchVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = useConfirmAction();
  const manage = can("bank:manage");

  function reload() {
    recRes.reload();
    setMatchVersion((v) => v + 1);
  }

  async function step(path: string, verb: string) {
    setBusy(true);
    await act({ title: `${verb} ${rec!.number}?`, confirmLabel: verb }, async () => {
      await api(`/api/v1/banking/reconciliations/${id}/${path}`, { method: "POST" });
      return `${rec!.number} ${path === "review" ? "marked as reviewed" : path === "approve" ? "approved" : path === "complete" ? "completed" : "sent back to draft"}`;
    }, reload);
    setBusy(false);
  }

  return (
    <Loadable resource={recRes}>
      {(r) => {
        const notReady = !r.ready ? "Finish the checks first" : undefined;
        const actions: ReactNode[] = [];
        if (r.status === "DRAFT" && manage && r.workflowEnabled)
          actions.push(
            <button key="review" type="button" className="btn btn-primary" disabled={!r.ready || busy} title={notReady} onClick={() => step("review", "Mark as reviewed")}>
              Mark as reviewed
            </button>,
          );
        if (r.status === "REVIEWED" && can("bank:approve"))
          actions.push(
            <button key="approve" type="button" className="btn btn-primary" disabled={!r.ready || busy} title={notReady} onClick={() => step("approve", "Approve")}>
              Approve
            </button>,
          );
        if ((r.status === "APPROVED" || (r.status === "DRAFT" && !r.workflowEnabled)) && can("bank:approve"))
          actions.push(
            <button key="complete" type="button" className="btn btn-primary" disabled={!r.ready || busy} title={notReady} onClick={() => step("complete", "Complete")}>
              <Lock size={15} aria-hidden="true" />
              Complete
            </button>,
          );

        return (
          <>
            <PageHeader
              title={`${r.number} · ${r.accountName}`}
              description={
                <>
                  Statement to {date(r.statementDate)} · <Badge tone={RECON_STATUS[r.status].tone}>{RECON_STATUS[r.status].label}</Badge>
                  {!r.workflowEnabled && r.status !== "COMPLETED" && <span className="muted"> · Approval workflow is off; it can be completed directly</span>}
                </>
              }
              back={{ to: "/banking/reconciliation", label: "Bank reconciliation" }}
              actions={
                <>
                  <button type="button" className="btn" onClick={() => window.print()}>
                    <Printer size={16} aria-hidden="true" />
                    Print
                  </button>
                  {live && manage && (
                    <Menu
                      label="More"
                      items={[
                        r.status === "DRAFT" && { label: "Change statement balance", onSelect: () => setEditing(true) },
                        r.status !== "DRAFT" && { label: "Send back to draft", onSelect: () => step("reopen", "Send back") },
                        {
                          label: "Discard reconciliation",
                          onSelect: () =>
                            act(
                              { title: `Discard ${r.number}?`, body: "Matches you made are kept; only this reconciliation is removed.", confirmLabel: "Discard", danger: true },
                              async () => {
                                await api(`/api/v1/banking/reconciliations/${id}`, { method: "DELETE" });
                                navigate("/banking/reconciliation");
                                return `${r.number} discarded`;
                              },
                            ),
                        },
                      ]}
                    />
                  )}
                  {actions}
                </>
              }
            />
            {editing && (
              <EditStatementForm
                rec={r}
                onClose={() => setEditing(false)}
                onSaved={() => {
                  setEditing(false);
                  reload();
                }}
              />
            )}

            <div className="no-print">
              <section className="figures" aria-label="Reconciliation position" style={{ "--cols": 3 } as CSSProperties}>
                <Figure label="Statement balance" currency={r.currency} value={amount(r.statementBalance, r.statementBalance % 1 ? 2 : 0)} note={`At ${date(r.statementDate)}`} />
                <Figure label="Balance in the books" currency={r.currency} value={amount(r.summary.bookBalance, r.summary.bookBalance % 1 ? 2 : 0)} note={`${r.glAccountCode} ${r.glAccountName}`} />
                <Figure
                  lead
                  label="Difference"
                  currency={r.currency}
                  value={amount(r.summary.difference, 2)}
                  tone={Math.abs(r.summary.difference) < 0.005 ? "positive" : "negative"}
                  note={Math.abs(r.summary.difference) < 0.005 ? "Adjusted balances agree" : "Adjusted bank less adjusted books"}
                />
              </section>

              {live && (
                <div className="panel section">
                  <Checks rec={r} />
                </div>
              )}

              {live && <MatchWorkspace accountId={r.financialAccountId} until={r.statementDate} version={matchVersion} onChanged={recRes.reload} />}
            </div>

            <section className="section">
              <ReconciliationReport rec={r} />
            </section>

            <section className="panel panel-body section no-print">
              <AttachmentsPanel
                entityType="BankReconciliation"
                entityId={r.id}
                title="Bank statements and working papers"
                locked={r.status === "COMPLETED" ? "the reconciliation is completed" : null}
              />
            </section>
          </>
        );
      }}
    </Loadable>
  );
}
