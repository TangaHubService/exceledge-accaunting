import { CalendarClock, Circle } from "lucide-react";
import { useState } from "react";
import { date } from "../lib/format";
import { useT } from "../lib/i18n";
import { Link } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import { useFeedback } from "./feedback";

type Started = {
  steps: Record<"company" | "books" | "bank" | "product" | "customer" | "invoice" | "bill", boolean>;
  yearEnding: { name: string; endDate: string; periodFrequency: string } | null;
};
export const useGettingStarted = () => useResource<Started>("/api/v1/workspace/getting-started");

/** Without a next financial year nothing can be saved after the last day, so this is said early and fixed in one click. */
export function NextYearNotice({ ending, onCreated }: { ending: Started["yearEnding"] | undefined; onCreated: () => void }) {
  const t = useT();
  const { api, can } = useSession();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  if (!ending) return null;
  const start = new Date(`${ending.endDate}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + 1);
  const end = new Date(start);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  end.setUTCDate(end.getUTCDate() - 1);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const name = `FY ${end.getUTCFullYear()}`;
  // A custom set of periods can't be guessed; the setup page asks for them.
  const oneClick = can("setup:prepare") && ending.periodFrequency !== "CUSTOM";

  async function create() {
    setBusy(true);
    try {
      await api("/api/v1/setup/financial-years", { method: "POST", body: JSON.stringify({ name, startDate: iso(start), endDate: iso(end), periodFrequency: ending!.periodFrequency, isCurrent: false }) });
      toast(t("{name} created", { name }));
      onCreated();
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="notice year-notice" role="status">
      <CalendarClock size={18} aria-hidden="true" />
      <div className="grow">
        <strong>{t("Your books end on {date}", { date: date(ending.endDate) })}</strong>
        <div>{t("Nothing can be saved after that day until the next financial year exists.")}</div>
      </div>
      {oneClick ? (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void create()}>
          {t("Create {name}", { name })}
        </button>
      ) : can("setup:prepare") ? (
        <Link className="btn btn-primary" to="/setup">{t("Open setup")}</Link>
      ) : (
        <span>{t("Ask an administrator or accountant to create it.")}</span>
      )}
    </div>
  );
}

const STEPS = [
  { key: "company", label: "Add your company details and TIN", to: "/settings/company", needs: "setup:prepare" },
  { key: "books", label: "Finish the accounting setup", to: "/setup", needs: "setup:prepare" },
  { key: "bank", label: "Add a bank, cash or mobile money account", to: "/banking", needs: "bank:manage" },
  { key: "product", label: "Add what you sell", to: "/products-services?new=1", needs: "inventory:manage" },
  { key: "customer", label: "Add your first customer", to: "/customers?new=1", needs: "ar:manage" },
  { key: "invoice", label: "Send your first invoice", to: "/sales/invoice/new", needs: "ar:manage" },
  { key: "bill", label: "Enter your first bill", to: "/expenses/bill/new", needs: "ap:manage" },
] as const;

/** What a new company still has to do. It ticks itself from the real records and leaves once everything is done. */
export function SetupChecklist({ steps }: { steps: Started["steps"] | undefined }) {
  const t = useT();
  const { can } = useSession();
  const mine = STEPS.filter((s) => can(s.needs));
  const done = mine.filter((s) => steps?.[s.key]).length;
  if (!steps || !mine.length || done === mine.length) return null;
  const next = mine.find((s) => !steps[s.key]);
  return (
    <section className="panel start-list">
      <header>
        <h2>{t("Get your books ready")}</h2>
        <span className="muted">{t("{done} of {all} done", { done, all: mine.length })}</span>
      </header>
      <div className="start-list-bar" aria-hidden="true"><span style={{ width: `${(done / mine.length) * 100}%` }} /></div>
      <ul>
        {mine
          .filter((s) => !steps[s.key])
          .map((s) => (
            <li key={s.key}>
              <Circle size={17} aria-hidden="true" />
              <span>{t(s.label)}</span>
              <Link className={`btn btn-sm ${s === next ? "btn-primary" : ""}`} to={s.to}>{t("Start")}</Link>
            </li>
          ))}
      </ul>
    </section>
  );
}
