import { Banknote, ChevronRight, Eye, EyeOff, Landmark, type LucideIcon, Smartphone, Wallet } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { NextYearNotice, SetupChecklist, useGettingStarted } from "../components/GettingStarted";
import { Badge, EmptyState } from "../components/ui";
import { useCompany } from "../lib/company";
import { amount, date, humanize, isoDay, money } from "../lib/format";
import { useT } from "../lib/i18n";
import { documentPath } from "../lib/lists";
import { monthKey, monthShort, shiftMonth, useMonthlyFigures } from "../lib/reports";
import { Link, navigate } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import { TXN_LABELS, type TxnKind } from "../lib/txn";
import type { AgeingReport, ApAgeingReport } from "../lib/types";

const BANK_ICONS: Record<string, LucideIcon> = { BANK: Landmark, MOBILE_MONEY: Smartphone, CASH: Banknote, PETTY_CASH: Wallet };

type CashHeld = { total: number; rows: Array<{ glAccountId: string; code: string; name: string; financialAccountId: string | null; kind: string | null; balance: number }> };
type Row = { id: string; kind: TxnKind; number: string; date: string; party: string; memo: string; amount: number; status: string };

/** Where a recent entry opens. Kinds without a page of their own are plain text. */
const OPENS: Partial<Record<string, [list: string, kind: string]>> = {
  invoice: ["invoices", "INVOICE"],
  payment: ["payments-received", "PAYMENT"],
  "credit-note": ["customer-credits", "CREDIT_NOTE"],
  estimate: ["estimates", "ESTIMATE"],
  "sales-order": ["estimates", "SALES_ORDER"],
  bill: ["bills", "BILL"],
  "bill-payment": ["bill-payments", "BILL_PAYMENT"],
  "supplier-credit": ["supplier-credits", "CREDIT_NOTE"],
  "purchase-order": ["purchase-orders", "PURCHASE_ORDER"],
  "item-receipt": ["goods-received", "ITEM_RECEIPT"],
  expense: ["expenses", "EXPENSE"],
  journal: ["journals", "JOURNAL"],
  "inventory-adjustment": ["stock-adjustments", "QUANTITY"],
};
const pathOf = (r: Row) => {
  const to = OPENS[r.kind];
  return to ? documentPath(to[0], { kind: to[1], id: r.id, date: r.date }) : null;
};

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};
const short = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : `${Math.round(n)}`);

function Chart({ rows }: { rows: Array<{ month: string; income: number; costs: number }> }) {
  const t = useT();
  const max = Math.max(1, ...rows.flatMap((r) => [r.income, r.costs]));
  return (
    <div className="ee-bar-chart ee-bar-chart-tall" role="img" aria-label={rows.map((r) => `${monthShort(r.month)}: ${t("Income")} ${short(r.income)}, ${t("Costs")} ${short(r.costs)}`).join("; ")}>
      <div className="ee-bar-y" aria-hidden="true">
        <span>{short(max)}</span>
        <span>{short(max / 2)}</span>
        <span>0</span>
      </div>
      <div className="ee-bar-plot">
        {rows.map((r) => (
          <div className="ee-bar-group" key={r.month}>
            <div className="ee-bars">
              <div className="ee-bar income" style={{ height: `${(Math.max(0, r.income) / max) * 100}%` }} title={`${t("Income")} ${amount(r.income)}`} />
              <div className="ee-bar expense" style={{ height: `${(Math.max(0, r.costs) / max) * 100}%` }} title={`${t("Costs")} ${amount(r.costs)}`} />
            </div>
            <span className="ee-bar-label">{monthShort(r.month)}</span>
          </div>
        ))}
      </div>
      <div className="ee-bar-legend">
        <span><i className="dot income" /> {t("Income")}</span>
        <span><i className="dot expense" /> {t("Costs")}</span>
      </div>
    </div>
  );
}

function Answer({ question, label, term, value, to, note, tone, res }: { question: string; label: string; term: string; value: string; to: string; note: ReactNode; tone?: "bad"; res: { error?: string; loading: boolean } }) {
  const t = useT();
  return (
    <Link to={to} className="answer">
      <span className="answer-q">{t(question)}</span>
      <strong className={`answer-value ${tone ?? ""}`}>{res.error ? "—" : res.loading ? "…" : value}</strong>
      <span className="answer-label">
        {t(label)} <small>{t(term)}</small>
      </span>
      <span className={`answer-note ${res.error ? "text-negative" : ""}`}>{res.error ?? note}</span>
    </Link>
  );
}

type Lines = Array<{ kind: string; outstanding: number; bucket: string; dueDate: string }> | undefined;
const sum = (lines: Lines, pick: (l: { bucket: string; dueDate: string }) => boolean) => (lines ?? []).filter((l) => l.kind === "DOCUMENT" && pick(l)).reduce((s, l) => s + l.outstanding, 0);

export function Overview() {
  const t = useT();
  const { can } = useSession();
  const { currency } = useCompany();
  const [hidden, setHidden] = useState(false);
  const started = useGettingStarted();
  const months = useMemo(() => [-5, -4, -3, -2, -1, 0].map((n) => shiftMonth(monthKey(isoDay()), n)), []);
  const figures = useMonthlyFigures(can("report:view") ? months : []);
  const banks = useResource<CashHeld>(can("bank:view") ? "/api/v1/banking/cash-held" : null);
  const ar = useResource<AgeingReport>(can("ar:view") ? "/api/v1/ar/ageing" : null);
  const ap = useResource<ApAgeingReport>(can("ap:view") ? "/api/v1/ap/ageing" : null);
  const activity = useResource<{ rows: Row[] }>(can("report:view") ? "/api/v1/workspace/transactions?pageSize=8" : null);

  const show = (n: number) => (hidden ? "••••••" : money(n, currency));
  const held = banks.data?.rows ?? [];
  const overdrawn = held.filter((r) => r.balance < 0);
  const now = figures.rows?.at(-1);
  const before = figures.rows?.at(-2);
  const soon = isoDay(new Date(Date.now() + 7 * 86_400_000));
  const today = isoDay();
  const late = sum(ar.data?.lines, (l) => l.bucket !== "CURRENT");
  // Money received or credited but not yet applied lowers the total owed, not the late invoices.
  const unused = -(ar.data?.lines ?? []).filter((l) => l.kind !== "DOCUMENT" && l.outstanding < 0).reduce((s, l) => s + l.outstanding, 0);
  const dueSoon = sum(ap.data?.lines, (l) => l.dueDate.slice(0, 10) <= soon);
  const rows = figures.rows?.map((r) => ({ month: r.month, income: r.revenue, costs: r.revenue - r.profit }));

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1>{t(greeting())}</h1>
          <p className="muted">{t("Here is how the business stands today, {date}.", { date: date(today) })}</p>
        </div>
        <button type="button" className="btn" aria-pressed={hidden} onClick={() => setHidden((h) => !h)}>
          {hidden ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
          {t(hidden ? "Show amounts" : "Hide amounts")}
        </button>
      </header>

      <NextYearNotice ending={started.data?.yearEnding} onCreated={started.reload} />
      <SetupChecklist steps={started.data?.steps} />

      <section className="answers" aria-label={t("Business at a glance")}>
        {can("bank:view") && <Answer question="How much money do I have?" label="Money you have" term="Cash and bank" value={show(banks.data?.total ?? 0)} tone={(banks.data?.total ?? 0) < 0 ? "bad" : undefined} to="/banking" res={banks} note={overdrawn.length ? t("Overdrawn: {names}", { names: overdrawn.map((r) => r.name).join(", ") }) : held.length === 1 ? t("In 1 account") : t("In {n} accounts", { n: held.length })} />}
        {can("ar:view") && <Answer question="Who owes me?" label="Money customers owe you" term="Accounts receivable" value={show(ar.data?.total ?? 0)} to="/reports/ageing" res={ar} note={late > 0 ? (unused > 0 ? t("{amount} is late, before {credit} of unused credit", { amount: show(late), credit: show(unused) }) : t("{amount} is late", { amount: show(late) })) : t("Nothing is late")} />}
        {can("ap:view") && <Answer question="What must I pay?" label="Money you owe suppliers" term="Accounts payable" value={show(ap.data?.total ?? 0)} to="/reports/payables-ageing" res={ap} note={dueSoon > 0 ? t("{amount} due by {date}", { amount: show(dueSoon), date: date(soon) }) : t("Nothing due in the next 7 days")} />}
        {can("report:view") && <Answer question="Am I making a profit?" label={(now?.profit ?? 0) < 0 ? "Loss this month" : "Profit this month"} term="Net profit" value={show(now?.profit ?? 0)} tone={(now?.profit ?? 0) < 0 ? "bad" : undefined} to={`/reports/statements?from=${months.at(-1)}-01&to=${today}`} res={figures} note={before ? t("Last month: {amount}", { amount: show(before.profit) }) : ""} />}
      </section>

      <div className="home-two">
        {can("report:view") && (
          <section className="panel panel-body">
            <div className="section-head">
              <h2 className="section-title">{t("Income and costs")}</h2>
              <span className="muted small">{t("Last 6 months")} · {currency}</span>
            </div>
            {figures.error ? <p className="text-negative" role="alert">{figures.error}</p> : hidden ? <p className="muted">{t("Amounts are hidden")}</p> : rows?.some((r) => r.income || r.costs) ? <Chart rows={rows} /> : <p className="muted">{t(figures.loading ? "Loading…" : "Nothing recorded yet")}</p>}
          </section>
        )}
        {can("bank:view") && (
          <section className="panel panel-body">
            <div className="section-head">
              <h2 className="section-title">{t("Your accounts")}</h2>
              <Link to="/banking">{t("See all")}</Link>
            </div>
            {banks.data && held.length === 0 && <EmptyState title={t("No bank accounts yet")} body={t("Add a bank or mobile money account first.")} action={<Link className="btn" to="/banking">{t("Go to accounts")}</Link>} />}
            <ul className="ee-bank-list">
              {held.map((b) => {
                const Icon = BANK_ICONS[b.kind ?? ""] ?? Wallet;
                return (
                  <li key={b.glAccountId}>
                    <button type="button" className="ee-bank-row" onClick={() => navigate(b.financialAccountId ? `/banking/accounts/${b.financialAccountId}` : "/banking")}>
                      <span className="ee-bank-icon"><Icon size={16} aria-hidden="true" /></span>
                      <span className="ee-bank-meta">
                        <strong>{b.name}</strong>
                        <small>{b.kind ? humanize(b.kind) : t("Ledger account {code}", { code: b.code })}</small>
                      </span>
                      {b.balance < 0 ? <Badge tone="negative">{t("Overdrawn")}</Badge> : null}
                      <strong className="ee-bank-bal">{hidden ? "••••••" : money(b.balance, currency)}</strong>
                      <ChevronRight size={16} aria-hidden="true" className="muted" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>

      {can("report:view") && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">{t("Latest entries")}</h2>
            <span className="muted small">{t("In each document's currency")}</span>
          </div>
          {activity.error ? (
            <p className="text-negative" role="alert">{activity.error}</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("Date")}</th>
                    <th>{t("Number")}</th>
                    <th className="hide-sm">{t("Name")}</th>
                    <th className="num">{t("Amount")}</th>
                    <th className="hide-sm">{t("Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.data?.rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted">{t("Nothing recorded yet")}</td>
                    </tr>
                  )}
                  {(activity.data?.rows ?? []).map((r) => {
                    const to = pathOf(r);
                    return (
                      <tr key={`${r.kind}-${r.id}`}>
                        <td className="nowrap">{date(r.date)}</td>
                        <td>
                          {to ? <Link to={to}>{r.number || TXN_LABELS[r.kind]}</Link> : r.number}
                          <span className="sub">{TXN_LABELS[r.kind] ?? humanize(r.kind)}</span>
                        </td>
                        <td className="hide-sm">{r.party || r.memo || "—"}</td>
                        <td className="num">{hidden ? "••••" : amount(r.amount)}</td>
                        <td className="hide-sm"><Badge tone={r.status === "Reversed" ? "negative" : r.status === "Posted" ? "positive" : "neutral"}>{r.status}</Badge></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
