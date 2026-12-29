import { useEffect, useMemo, useState } from "react";
import { useT } from "../../lib/i18n";
import { type MenuOptions, menuPages } from "../../lib/menu";
import { Link } from "../../lib/router";
import { useSession } from "../../lib/session";
import { Drawer } from "../ui";

const JOBS = [
  { label: "Bill a customer", to: "/sales/invoice/new", needs: "ar:manage" },
  { label: "Record money a customer paid", to: "/sales/receive-payment/new", needs: "ar:manage" },
  { label: "Record something you spent", to: "/expenses/list?new=1", needs: "expense:manage" },
  { label: "Enter and pay a supplier's bill", to: "/bills", needs: "ap:manage" },
  { label: "Check the bank against your books", to: "/banking/reconciliation", needs: "bank:view" },
  { label: "See whether you made a profit", to: "/reports/statements", needs: "report:view" },
] as const;

/** Finds a page by name and lists the keys that work. It gives no answers it can't back up. */
export function HelpDrawer({ open, onClose, options }: { open: boolean; onClose: () => void; options: MenuOptions }) {
  const t = useT();
  const { can } = useSession();
  const [q, setQ] = useState("");
  useEffect(() => {
    if (open) setQ("");
  }, [open]);
  const pages = useMemo(() => menuPages(can, options), [can, options]);
  if (!open) return null;
  const text = q.trim().toLowerCase();
  const found = text ? pages.filter((p) => [p.label, t(p.label), p.group].some((x) => x.toLowerCase().includes(text))).slice(0, 12) : [];
  const jobs = JOBS.filter((j) => can(j.needs));
  const cmd = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘ K" : "Ctrl K";

  return (
    <Drawer title={t("Help")} onClose={onClose}>
      <div className="help">
        <label className="help-find">
          <span>{t("Find a page")}</span>
          <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Type what you want to do, for example “bills”")} />
        </label>
        {text &&
          (found.length ? (
            <ul className="help-list">
              {found.map((p) => (
                <li key={p.to + p.label}>
                  <Link to={p.to} onClick={onClose}>
                    <span>{t(p.label)}</span>
                    <small>{p.group.split(" · ").map((x) => t(x)).join(" · ")}</small>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">{t("Nothing matches")}</p>
          ))}
        {jobs.length > 0 && (
          <>
            <h3>{t("Common jobs")}</h3>
            <ul className="help-list">
              {jobs.map((j) => (
                <li key={j.to}>
                  <Link to={j.to} onClick={onClose}>
                    <span>{t(j.label)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
        <h3>{t("Keyboard")}</h3>
        <dl className="help-keys">
          <div><dt>{cmd}</dt><dd>{t("Open search")}</dd></div>
          <div><dt>Esc</dt><dd>{t("Close a panel or menu")}</dd></div>
          <div><dt>Tab</dt><dd>{t("Move between fields")}</dd></div>
          <div><dt>↑ ↓</dt><dd>{t("Move through the menu")}</dd></div>
        </dl>
      </div>
    </Drawer>
  );
}
