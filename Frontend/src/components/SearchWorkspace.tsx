import { FileText, LayoutList, Package, Search, Truck, UserRound, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { date, money } from "../lib/format";
import { useT } from "../lib/i18n";
import { documentPath, type SearchResult } from "../lib/lists";
import { type MenuOptions, menuPages } from "../lib/menu";
import { navigate } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import { ALL_REPORTS, reportHref } from "../lib/reports";

type Hit = { key: string; group: string; icon: ReactNode; title: string; detail: string; to: string };

const LABELS: Record<string, string> = {
  INVOICE: "Invoice", SALES_RECEIPT: "Sales receipt", ESTIMATE: "Estimate", SALES_ORDER: "Sales order", PROPOSAL: "Proposal", PAYMENT: "Payment", DEPOSIT: "Advance payment", CREDIT_NOTE: "Credit note", WRITE_OFF: "Bad debt written off", REFUND: "Refund",
  BILL: "Bill", BILL_PAYMENT: "Bill payment", PURCHASE_ORDER: "Purchase order", ITEM_RECEIPT: "Goods received", EXPENSE: "Expense", JOURNAL: "Journal", QUANTITY: "Stock adjustment", VALUE: "Stock adjustment",
};

export function SearchWorkspace({ open, onClose, options }: { open: boolean; onClose: () => void; options: MenuOptions }) {
  if (!open) return null;
  return createPortal(<SearchBox onClose={onClose} options={options} />, document.body);
}

function SearchBox({ onClose, options }: { onClose: () => void; options: MenuOptions }) {
  const t = useT();
  const { can } = useSession();
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => previous?.focus();
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(text.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [text]);

  const found = useResource<SearchResult>(term.length > 1 ? `/api/v1/workspace/search?q=${encodeURIComponent(term)}` : null);
  const pages = useMemo(() => menuPages(can, options), [can, options]);

  const hits = useMemo<Hit[]>(() => {
    const q = text.trim().toLowerCase();
    const size = 17;
    const page = pages
      .filter((p) => !q || t(p.label).toLowerCase().includes(q) || p.label.toLowerCase().includes(q))
      .slice(0, q ? 6 : 8)
      .map((p) => ({ key: `p${p.to}${p.label}`, group: "Pages", icon: <LayoutList size={size} />, title: t(p.label), detail: p.group.split(" · ").map((x) => t(x)).join(" · "), to: p.to }));
    if (!q) return page;
    const reports = can("report:view")
      ? ALL_REPORTS.filter((r) => r.name.toLowerCase().includes(q)).slice(0, 5).map((r) => ({ key: `r${r.name}`, group: "Reports", icon: <FileText size={size} />, title: r.name, detail: "", to: reportHref(r) }))
      : [];
    const d = found.data;
    return [
      ...(d?.customers ?? []).map((c) => ({ key: c.id, group: "Customers", icon: <UserRound size={size} />, title: c.name, detail: c.code, to: `/customers/${c.id}` })),
      ...(d?.suppliers ?? []).map((s) => ({ key: s.id, group: "Suppliers", icon: <Truck size={size} />, title: s.name, detail: s.code, to: `/suppliers/${s.id}` })),
      ...(d?.documents ?? []).map((x) => ({ key: x.id, group: "Documents", icon: <FileText size={size} />, title: `${t(x.list === "supplier-credits" ? "Supplier credit" : (LABELS[x.kind] ?? x.kind))} ${x.number}`, detail: [x.party, date(x.date), money(x.amount, x.currency)].filter(Boolean).join(" · "), to: documentPath(x.list, x) })),
      ...(d?.items ?? []).map((i) => ({ key: i.id, group: "Products", icon: <Package size={size} />, title: i.name, detail: i.sku ?? "", to: `/products-services?q=${encodeURIComponent(i.name)}` })),
      ...page,
      ...reports,
    ];
  }, [text, found.data, pages, can, t]);

  useEffect(() => setAt(0), [text, found.data]);
  useEffect(() => {
    // Newer browsers return a promise here, which an effect must not return.
    void list.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [at]);

  function go(hit: Hit | undefined) {
    if (!hit) return;
    onClose();
    navigate(hit.to);
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") onClose();
    else if (e.key === "Enter" && e.target === input.current) go(hits[at]);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setAt((i) => Math.max(0, Math.min(hits.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
    }
  }

  const waiting = term.length > 1 && (found.loading || term !== text.trim());
  return (
    <div className="find" onKeyDown={onKey}>
      <div className="find-back" onClick={onClose} aria-hidden="true" />
      <div className="find-box" role="dialog" aria-modal="true" aria-label={t("Search")}>
        <div className="find-head">
          <Search size={19} aria-hidden="true" />
          <input ref={input} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Search customers, documents, amounts or pages")} aria-label={t("Search")} aria-controls="find-hits" aria-activedescendant={hits[at] ? `find-${at}` : undefined} role="combobox" aria-expanded="true" autoComplete="off" />
          <button type="button" className="ee-icon-btn" onClick={onClose} aria-label={t("Close")}>
            <X size={18} />
          </button>
        </div>
        <div className="find-hits" id="find-hits" role="listbox" ref={list} aria-label={t("Results")} aria-busy={waiting}>
          {hits.map((h, i) => (
            <div key={h.key} role="presentation">
              {h.group !== hits[i - 1]?.group && <div className="find-group">{t(h.group)}</div>}
              <button id={`find-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} className={`find-hit ${i === at ? "on" : ""}`} onMouseEnter={() => setAt(i)} onClick={() => go(h)}>
                {h.icon}
                <span>
                  <strong>{h.title}</strong>
                  {h.detail && <small>{h.detail}</small>}
                </span>
              </button>
            </div>
          ))}
          {found.error && <p className="find-note bad" role="alert">{found.error}</p>}
          {!found.error && waiting && <p className="find-note">{t("Searching…")}</p>}
          {!found.error && !waiting && !hits.length && <p className="find-note">{t("Nothing found for “{q}”. Try a name, a number such as INV-0001, or an amount.", { q: text.trim() })}</p>}
        </div>
      </div>
    </div>
  );
}
