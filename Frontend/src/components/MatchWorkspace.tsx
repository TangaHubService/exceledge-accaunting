import { Lock, Unlink, WandSparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { amount, date, plural } from "../lib/format";
import { useResource, useSession } from "../lib/session";
import type { MatchingWorkspace, StatementLine } from "../lib/types";
import { RecordLineForm, useConfirmAction } from "./BankingForms";
import { useFeedback } from "./feedback";
import { Badge, Loadable } from "./ui";

const signed = (n: number) => amount(n, n % 1 ? 2 : 0);

/** Statement lines beside the book entries they could be, for one account. Used while reconciling and on its own page. */
export function MatchWorkspace({ accountId, until, version = 0, onChanged }: { accountId: string; until?: string; version?: number; onChanged: () => void }) {
  const { can, api } = useSession();
  const { toast } = useFeedback();
  const act = useConfirmAction();
  const manage = can("bank:manage");
  const ws = useResource<MatchingWorkspace>(`/api/v1/banking/accounts/${accountId}/matching${until ? `?until=${until}` : ""}`);
  const [lineSel, setLineSel] = useState<Set<string>>(new Set());
  const [entrySel, setEntrySel] = useState<Set<string>>(new Set());
  const [recording, setRecording] = useState<StatementLine | null>(null);
  const [busy, setBusy] = useState(false);
  const reloadLines = ws.reload;
  useEffect(() => {
    if (!version) return;
    reloadLines();
    setLineSel(new Set());
    setEntrySel(new Set());
  }, [version, reloadLines]);

  function reload() {
    reloadLines();
    setLineSel(new Set());
    setEntrySel(new Set());
    onChanged();
  }

  const lineTotal = useMemo(() => (ws.data?.lines ?? []).filter((l) => lineSel.has(l.id)).reduce((s, l) => s + l.amount, 0), [ws.data, lineSel]);
  const entryTotal = useMemo(() => (ws.data?.entries ?? []).filter((e) => entrySel.has(e.id)).reduce((s, e) => s + e.amount, 0), [ws.data, entrySel]);
  const selDiff = Math.round((lineTotal - entryTotal) * 10000) / 10000;
  const selCount = lineSel.size + entrySel.size;

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setter(next);
  };

  async function match() {
    setBusy(true);
    try {
      await api(`/api/v1/banking/accounts/${accountId}/matches`, { method: "POST", body: JSON.stringify({ lineIds: [...lineSel], entryIds: [...entrySel] }) });
      reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }

  async function markCleared() {
    setBusy(true);
    try {
      await api(`/api/v1/banking/accounts/${accountId}/cleared`, { method: "POST", body: JSON.stringify({ entryIds: [...entrySel] }) });
      toast(`${plural(entrySel.size, "entry", "entries")} marked as cleared`);
      reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="section">
        <div className="section-head">
          <h2 className="section-title">Match the statement to the books</h2>
          {manage && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await act({ title: "Match automatically?", body: "Pairs statement lines with book entries of the same amount where the reference or date makes the pair unambiguous.", confirmLabel: "Auto-match" }, async () => {
                  const res = await api<{ matched: number }>(`/api/v1/banking/accounts/${accountId}/auto-match`, { method: "POST" });
                  return res.matched ? `${plural(res.matched, "pair")} matched` : "No unambiguous pairs found";
                }, reload);
                setBusy(false);
              }}
            >
              <WandSparkles size={14} aria-hidden="true" />
              Auto-match
            </button>
          )}
        </div>
        <Loadable resource={ws}>
          {(w) => (
            <>
              <div className="two-col match-grid">
                <div className="table-wrap">
                  <div className="match-head">
                    On the statement <span className="muted">· {w.lines.length} not matched</span>
                  </div>
                  {w.lines.length === 0 ? (
                    <p className="all-clear">
                      {w.matches.some((m) => m.lines.length > 0) ? `Every statement line ${until ? `up to ${date(until)} ` : ""}is matched.` : `No statement lines ${until ? `up to ${date(until)} ` : ""}yet. Import the bank statement to match it.`}
                    </p>
                  ) : (
                    <table className="table">
                      <tbody>
                        {w.lines.map((l) => (
                          <tr key={l.id} className={`selectable ${lineSel.has(l.id) ? "selected" : ""}`} onClick={() => manage && toggle(lineSel, setLineSel, l.id)}>
                            <td style={{ width: 28 }}>
                              <input type="checkbox" checked={lineSel.has(l.id)} readOnly disabled={!manage} aria-label={`Select ${l.description}`} />
                            </td>
                            <td className="nowrap muted">{date(l.date)}</td>
                            <td>
                              {l.description}
                              {(l.reference || l.chequeNumber) && <span className="sub">{[l.reference, l.chequeNumber && `Cheque ${l.chequeNumber}`].filter(Boolean).join(" · ")}</span>}
                            </td>
                            <td className={`num ${l.amount > 0 ? "text-positive" : ""}`}>{signed(l.amount)}</td>
                            <td style={{ width: 70 }}>
                              {manage && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-quiet"
                                  title="Post it in the books and match"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRecording(l);
                                  }}
                                >
                                  Record
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                <div className="table-wrap">
                  <div className="match-head">
                    In the books <span className="muted">· {w.entries.length} not matched</span>
                    {manage && w.entries.length > 0 && (
                      <button type="button" className="btn btn-sm btn-quiet" style={{ marginLeft: 8 }} onClick={() => setEntrySel(entrySel.size === w.entries.length ? new Set() : new Set(w.entries.map((e) => e.id)))}>
                        {entrySel.size === w.entries.length ? "Untick all" : "Tick all"}
                      </button>
                    )}
                    {manage && w.entries.length > 0 && (
                      <p className="small muted" style={{ margin: "4px 0 0", fontWeight: 400 }}>No statement file? Tick the entries your bank shows, then mark them as cleared.</p>
                    )}
                  </div>
                  {w.entries.length === 0 ? (
                    <p className="all-clear">Every book entry {until ? `up to ${date(until)} ` : ""}is matched.</p>
                  ) : (
                    <table className="table">
                      <tbody>
                        {w.entries.map((e) => (
                          <tr key={e.id} className={`selectable ${entrySel.has(e.id) ? "selected" : ""}`} onClick={() => manage && toggle(entrySel, setEntrySel, e.id)}>
                            <td style={{ width: 28 }}>
                              <input type="checkbox" checked={entrySel.has(e.id)} readOnly disabled={!manage} aria-label={`Select ${e.description ?? e.journalNumber}`} />
                            </td>
                            <td className="nowrap muted">{date(e.date)}</td>
                            <td>
                              {e.description || e.journalNumber}
                              <span className="sub">{[e.partyName, e.chequeNumber && `Cheque ${e.chequeNumber}`, e.documentNumber, e.journalNumber].filter(Boolean).join(" · ")}</span>
                            </td>
                            <td className={`num ${e.amount > 0 ? "text-positive" : ""}`}>{signed(e.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {selCount > 0 && (
                <div className="selection-bar" role="status">
                  <span>
                    Statement <strong className="amount">{signed(lineTotal)}</strong>
                  </span>
                  <span>
                    Books <strong className="amount">{signed(entryTotal)}</strong>
                  </span>
                  <span className={Math.abs(selDiff) < 0.005 ? "text-positive" : "text-negative"}>
                    Difference <strong className="amount">{signed(selDiff)}</strong>
                  </span>
                  <span className="grow" />
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => {
                      setLineSel(new Set());
                      setEntrySel(new Set());
                    }}
                  >
                    <X size={14} aria-hidden="true" />
                    Clear
                  </button>
                  {lineSel.size === 0 && entrySel.size > 0 && (
                    <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={markCleared}>
                      Mark {entrySel.size} as cleared
                    </button>
                  )}
                  <button
                    type="button"
                    className={lineSel.size ? "btn btn-sm btn-primary" : "btn btn-sm"}
                    disabled={busy || selCount < 2 || Math.abs(selDiff) >= 0.005}
                    title={selCount < 2 ? "Select at least two items" : Math.abs(selDiff) >= 0.005 ? "The selected totals must be equal" : undefined}
                    onClick={match}
                  >
                    Match {selCount} items
                  </button>
                </div>
              )}

              {w.matches.length > 0 && (
                <details className="matched section">
                  <summary>
                    Matched items <span className="muted">· {w.matches.length}</span>
                  </summary>
                  <div className="table-wrap">
                    <table className="table">
                      <tbody>
                        {w.matches.map((m) => (
                          <tr key={m.id}>
                            <td style={{ width: 110 }}>
                              <Badge tone={m.method === "AUTO" ? "info" : m.method === "RECORDED" ? "positive" : "neutral"}>{m.method === "AUTO" ? "Auto" : m.method === "RECORDED" ? "Recorded" : m.method === "CLEARED" ? "Cleared" : "Manual"}</Badge>
                            </td>
                            <td>
                              {m.lines.map((l) => (
                                <div key={l.id}>
                                  <span className="muted">{date(l.date)}</span> {l.description} <span className="amount">{signed(l.amount)}</span>
                                </div>
                              ))}
                              {m.lines.length === 0 && <span className="muted">{m.method === "CLEARED" ? "Ticked as cleared by hand" : "Book entries that cancel each other"}</span>}
                            </td>
                            <td className="hide-sm">
                              {m.entries.map((e) => (
                                <div key={e.id}>
                                  <span className="muted">{e.journalNumber}</span> <span className="amount">{signed(e.amount)}</span>
                                </div>
                              ))}
                            </td>
                            <td style={{ width: 44 }}>
                              {m.locked ? (
                                <Lock size={14} className="subtle" aria-label="Locked by a completed reconciliation" />
                              ) : (
                                manage && (
                                  <button
                                    type="button"
                                    className="icon-button"
                                    aria-label="Unmatch"
                                    title="Unmatch"
                                    onClick={() =>
                                      act(
                                        {
                                          title: m.method === "CLEARED" ? "Untick this entry?" : "Unmatch these items?",
                                          body: m.method === "RECORDED" ? "The transaction recorded from the statement stays posted; reverse it from Bank transactions if it was wrong." : undefined,
                                          confirmLabel: "Unmatch",
                                        },
                                        async () => {
                                          await api(`/api/v1/banking/matches/${m.id}`, { method: "DELETE" });
                                          return "Unmatched";
                                        },
                                        reload,
                                      )
                                    }
                                  >
                                    <Unlink size={15} aria-hidden="true" />
                                  </button>
                                )
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </>
          )}
        </Loadable>
      </section>
      {recording && (
        <RecordLineForm
          line={recording}
          onClose={() => setRecording(null)}
          onSaved={() => {
            setRecording(null);
            reload();
          }}
        />
      )}
    </>
  );
}
