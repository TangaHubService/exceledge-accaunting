import { Send } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { EmptyState, Loadable, PageHeader } from "../components/ui";
import { date } from "../lib/format";
import { Link } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import type { AiStatus } from "./settings/AiSettings";

type Source = { id: string; name: string; from: string; to: string };
type Turn = { question: string; answer?: string; reports?: Source[]; error?: string };

const PAGES: Record<string, string> = {
  "profit-and-loss": "/reports/statements", "balance-sheet": "/reports/statements", "cash-flow": "/reports/statements", "financial-statements": "/reports/statements",
  "trial-balance": "/reports/trial-balance", "receivables-ageing": "/reports/ageing", "payables-ageing": "/reports/payables-ageing", vat: "/tax", "withholding-tax": "/reports/withholding-tax",
};
const EXAMPLES = ["Who owes me the most money?", "How did this month compare with last month?", "What did I spend the most on this year?", "Which category fits a payment for office internet?"];

export function Assistant() {
  const { can } = useSession();
  const status = useResource<AiStatus>("/api/v1/assistant/status");
  return (
    <>
      <PageHeader title="Assistant" description="Ask about your books in your own words. It reads the reports you may open and can't change anything." />
      <Loadable resource={status}>
        {(s) =>
          !s.available ? <EmptyState title="Not available yet" body="No AI account is connected to this server." />
          : !s.assistant ? <EmptyState title="The assistant is off" body={can("setup:view") ? <>It sends questions and report figures to an outside service, so your company chooses whether to use it. <Link to="/settings/ai">Open AI helpers</Link></> : "An administrator can turn it on in settings."} />
          : <Conversation />
        }
      </Loadable>
    </>
  );
}

function Conversation() {
  const { api } = useSession();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (turns.length) end.current?.scrollIntoView({ block: "nearest" });
  }, [turns]);

  async function ask(question: string) {
    const q = question.trim();
    if (q.length < 2 || running.current) return;
    running.current = true;
    setBusy(true);
    setText("");
    const earlier = turns.filter((t) => t.answer).slice(-10).map((t) => ({ question: t.question, answer: t.answer!.slice(0, 20_000) }));
    setTurns((v) => [...v, { question: q }]);
    const finish = (patch: Partial<Turn>) => setTurns((v) => [...v.slice(0, -1), { question: q, ...patch }]);
    try {
      finish(await api<{ answer: string; reports: Source[] }>("/api/v1/assistant/ask", { method: "POST", body: JSON.stringify({ question: q, earlier }) }));
    } catch (e) {
      finish({ error: (e as Error).message });
      setText(q);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="ask">
      {turns.length ? (
        <ol className="ask-turns" aria-live="polite">
          {turns.map((t, i) => (
            <li key={i}>
              <p className="ask-question">{t.question}</p>
              {t.error ? <p className="text-negative" role="alert">{t.error}</p> : t.answer ? (
                <div className="ask-answer">
                  <p>{t.answer}</p>
                  {t.reports?.length ? (
                    <p className="small muted">From {t.reports.map((r, n) => <span key={`${r.id}${r.from}${r.to}`}>{n ? "; " : ""}<Link to={PAGES[r.id] ?? `/reports/view/${r.id}`}>{r.name}</Link>, {date(r.from)} to {date(r.to)}</span>)}</p>
                  ) : <p className="small muted">No report was opened for this answer.</p>}
                </div>
              ) : <p className="muted" role="status">Reading your reports…</p>}
            </li>
          ))}
        </ol>
      ) : (
        <div className="ask-examples">
          <p className="muted">Try one of these, or type your own.</p>
          {EXAMPLES.map((x) => <button key={x} type="button" className="btn" onClick={() => void ask(x)}>{x}</button>)}
        </div>
      )}
      <div ref={end} />
      <form className="ask-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(text); }}>
        <label className="sr-only" htmlFor="ask-box">Your question</label>
        <textarea id="ask-box" className="input" rows={2} maxLength={2000} placeholder="Ask about sales, costs, VAT or who owes you" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(text); } }} />
        <button type="submit" className="btn btn-primary" disabled={busy || text.trim().length < 2}><Send size={16} aria-hidden="true" /> {busy ? "Working…" : "Ask"}</button>
      </form>
      <p className="muted small">Answers can be wrong. Check the report before you act on a figure. This conversation is cleared when you leave the page.</p>
    </div>
  );
}
