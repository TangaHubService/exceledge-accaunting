import { CalendarClock, Download } from "lucide-react";
import { useState } from "react";
import { Link } from "../lib/router";
import { useSession } from "../lib/session";
import { useFeedback } from "./feedback";

const FORMATS = [
  { format: "csv", label: "CSV" },
  { format: "xlsx", label: "Excel" },
  { format: "pdf", label: "PDF" },
] as const;

/** Leads to a new schedule that emails this report by itself. `report` is its name on the server. */
export function EmailRegularly({ report, className = "btn" }: { report: string; className?: string }) {
  const { can } = useSession();
  if (!can("close:manage")) return null;
  return (
    <Link className={`${className} no-print`} to={`/reports/scheduled?new=${report}`}>
      <CalendarClock size={14} aria-hidden="true" />
      Email regularly
    </Link>
  );
}

/** Downloads `path` (a report endpoint) with `format=csv|xlsx|pdf` added, using the signed-in session. */
export function ExportButtons({ path, filename, schedule }: { path: string; filename: string; schedule?: string }) {
  const { download } = useSession();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState<string | null>(null);
  const href = (format: string) => `${path}${path.includes("?") ? "&" : "?"}format=${format}`;
  return (
    <div className="no-print" style={{ display: "inline-flex", flexWrap: "wrap", gap: 6 }} role="group" aria-label="Export">
      {FORMATS.map(({ format, label }) => (
        <button
          key={format}
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={() => {
            setBusy(format);
            download(href(format), `${filename}.${format}`)
              .catch((err: Error) => toast(err.message, { error: true }))
              .finally(() => setBusy(null));
          }}
        >
          <Download size={14} aria-hidden="true" />
          {busy === format ? "Preparing…" : label}
        </button>
      ))}
      {schedule && <EmailRegularly report={schedule} />}
    </div>
  );
}
