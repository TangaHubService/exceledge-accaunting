import { BarChart3, Building2, ChevronDown, FilePen, FileText, Landmark, ListFilter, Plus, ReceiptText, ScrollText, X } from "lucide-react";
import { type LucideIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { ALL_REPORTS, reportHref } from "../../lib/reports";
import { Link, navigate, setQueryParam,} from "../../lib/router";
import { Menu } from "../ui";

/* ── Sidebar ────────────────────────────────────────────── */

/* ── Modal shell ────────────────────────────────────────── */

export function Modal({ title, onClose, children, footer, width = 760, hideClose }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; hideClose?: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [onClose]);
  return (
    <div className="rp-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="rp-modal" style={{ maxWidth: width }} role="dialog" aria-modal="true" ref={panel} tabIndex={-1}>
        {!hideClose && (
          <button type="button" className="rp-modal-close" onClick={onClose} aria-label="Close">
            <X size={22} aria-hidden="true" />
          </button>
        )}
        {title && <h2 className="rp-modal-title">{title}</h2>}
        <div>{children}</div>
        {footer && <div className="rp-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ── Report picker ──────────────────────────────────────── */

export function ReportPicker() {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (q ? ALL_REPORTS.filter((r) => r.name.toLowerCase().includes(q)) : ALL_REPORTS).slice(0, 40);
  }, [text]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  return (
    <div className="rp-picker" ref={ref}>
      <input
        placeholder="Type report name here"
        aria-label="Find a report"
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && matches[0]) navigate(reportHref(matches[0]));
          if (e.key === "Escape") setOpen(false);
        }}
      />
      <button type="button" aria-label="Show all reports" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="rp-picker-list" role="listbox">
          {matches.length === 0 ? (
            <p>No report has that name.</p>
          ) : (
            matches.map((r) => (
              <Link key={r.name} to={reportHref(r)} role="option" onClick={() => setOpen(false)}>
                {r.name}
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/* ── Create new report ──────────────────────────────────── */

const REPORT_TYPES: Array<{ id: string; label: string; icon: LucideIcon; slug: string }> = [
  { id: "blank", label: "Blank", icon: Plus, slug: "profit-and-loss-by-month" },
  { id: "invoice", label: "Invoice", icon: FileText, slug: "invoice-list" },
  { id: "expenses", label: "Expenses", icon: ReceiptText, slug: "expense-list" },
  { id: "sales", label: "Sales", icon: BarChart3, slug: "income-by-customer-summary" },
  { id: "bills", label: "Bills", icon: ScrollText, slug: "purchase-list" },
  { id: "journal", label: "Journal Entry", icon: FilePen, slug: "journal-entries" },
  { id: "banking", label: "Banking Transactions", icon: Landmark, slug: "banking-transactions" },
  { id: "transactions", label: "Transactions List", icon: ListFilter, slug: "banking-transactions" },
];

export function ReportTypeModal({ onClose }: { onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const create = () => {
    const type = REPORT_TYPES.find((t) => t.id === picked);
    if (!type) return;
    onClose();
    navigate(`/reports/view/${type.slug}?new=1&type=${encodeURIComponent(type.label)}`);
  };
  return (
    <Modal
      title="Select the report type"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="rp-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="rp-btn rp-btn-primary" disabled={!picked} onClick={create}>
            Create
          </button>
        </>
      }
    >
      <div className="rp-type-grid" role="radiogroup" aria-label="Report type">
        {REPORT_TYPES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={picked === t.id} className={`rp-type ${picked === t.id ? "on" : ""}`} onClick={() => setPicked(t.id)} onDoubleClick={create}>
            <t.icon size={46} strokeWidth={1.5} aria-hidden="true" />
            <span>{t.label}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function CreateReportButton() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rp-split">
      <button type="button" className="rp-btn rp-btn-primary" onClick={() => setOpen(true)}>
        Create new report
      </button>
      <Menu
        label={null}
        ariaLabel="More ways to create a report"
        triggerClassName="rp-btn rp-btn-primary rp-split-caret"
        items={[
          { label: "Custom report", icon: Plus, onSelect: () => setOpen(true) },
          { label: "Management report", icon: Building2, onSelect: () => navigate("/reports/management?new=1") },
          { label: "KPI", icon: BarChart3, onSelect: () => navigate("/reports/kpis?new=1") },
        ]}
      />
      {open && <ReportTypeModal onClose={() => setOpen(false)} />}
    </div>
  );
}

export function AskQuestion({ children = "Ask a question", button }: { children?: ReactNode; button?: boolean }) {
  return (
    <button type="button" className={button ? "rp-btn" : "rp-link rp-ask"} onClick={() => setQueryParam("assistant", "1")}>
      {children}
    </button>
  );
}

/* ── Planning hero ──────────────────────────────────────── */

export function PlanningHero({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rp-hero">
      <div className="rp-hero-copy">
        <h2>{title}</h2>
        {children}
      </div>
      <img src="/illustrations/planning-hero.png" alt="" className="rp-hero-art" />
    </section>
  );
}

export function PageTitle({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="rp-title-row">
      <h1>{title}</h1>
      {actions && <div className="rp-actions no-print">{actions}</div>}
    </div>
  );
}

export function RpSelect<T extends string>({ value, onChange, options, label, className = "" }: { value: T; onChange: (v: T) => void; options: ReadonlyArray<{ key: T; label: string }>; label: string; className?: string }) {
  return (
    <select className={`rp-select ${className}`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.key} value={o.key}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
