import { Download, Printer } from "lucide-react";
import { useState } from "react";
import { useFeedback } from "../components/feedback";
import { Badge, Drawer, EmptyState, Loadable, PageHeader, Pagination } from "../components/ui";
import { useT } from "../lib/i18n";
import { entityHref, entityTypeLabel } from "../lib/approvals";
import { date, dateTime, humanize } from "../lib/format";
import { toQuery, usePagedResource, type Paged } from "../lib/pagination";
import { useUserNames } from "../lib/people";
import { Link } from "../lib/router";
import { useSession } from "../lib/session";
import type { AuditEvent } from "../lib/types";

type AuditRow = AuditEvent & { ipAddress?: string | null };
type AuditPage = Paged<AuditRow> & { users: number[]; entityTypes: string[] };

const RANGES = ["Today", "This week", "This month", "Last month", "All dates"] as const;
type Range = (typeof RANGES)[number];

/** The period as exact times, so a day means the reader's own day. */
function rangeOf(range: Range): { from?: string; to?: string } {
  const now = new Date();
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  if (range === "Today") return { from: new Date(y, m, d).toISOString() };
  if (range === "This week") return { from: new Date(y, m, d - ((now.getDay() + 6) % 7)).toISOString() };
  if (range === "This month") return { from: new Date(y, m, 1).toISOString() };
  if (range === "Last month") return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(new Date(y, m, 1).getTime() - 1).toISOString() };
  return {};
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** A saved value in words: times as dates, a linked record by its name, a list by what is in it. */
function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? (value.endsWith("T00:00:00.000Z") ? date(value) : dateTime(value)) : /^[A-Z]+(_[A-Z]+)+$/.test(value) ? humanize(value) : value;
  if (Array.isArray(value)) return value.length ? value.map(show).join("\n") : "—";
  if (!isRecord(value)) return String(value);
  const label = value.name ?? value.documentNumber ?? value.number ?? value.description;
  if (typeof label === "string" && label) return typeof value.code === "string" ? `${value.code} ${label}` : label;
  return Object.entries(value).filter(([key, v]) => !INTERNAL.test(key) && v !== null && v !== "").map(([key, v]) => `${fieldName(key)}: ${show(v)}`).join("\n") || "—";
}

/** Links between database rows, which mean nothing to a reader. */
const INTERNAL = /^id$|Id$|^updatedAt$/;

/** "taxIdentificationNumber" as words. */
const fieldName = (key: string) => humanize(key.replace(/([a-z\d])([A-Z])/g, "$1_$2"));

function Changes({ event }: { event: AuditRow }) {
  const t = useT();
  const { beforeJson: before, afterJson: after } = event;
  if ((before === null || before === undefined) && (after === null || after === undefined)) return <p className="muted">{t("No further details were recorded for this event.")}</p>;
  const [b, a] = [isRecord(before) ? before : before == null ? {} : { value: before }, isRecord(after) ? after : after == null ? {} : { value: after }];
  const both = before != null && after != null;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !INTERNAL.test(k)).filter((k) => !both || JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  if (keys.length === 0) return <p className="muted">{t("Saved with no change to its details.")}</p>;
  return (
    <div className="table-wrap">
      <table className="table audit-changes">
        <thead>
          <tr>
            <th>{t("Detail")}</th>
            {before != null && <th>{t("Before")}</th>}
            {after != null && <th>{t("After")}</th>}
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k}>
              <td>{fieldName(k)}</td>
              {before != null && <td>{show(b[k])}</td>}
              {after != null && <td>{show(a[k])}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditLog() {
  const { download } = useSession();
  const { toast } = useFeedback();
  const t = useT();
  const who = useUserNames();
  const [userId, setUserId] = useState("");
  const [range, setRange] = useState<Range>("This month");
  const [entityType, setEntityType] = useState("");
  const [viewing, setViewing] = useState<AuditRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const params = { userId, entityType, ...rangeOf(range) };
  const list = usePagedResource<AuditRow>("/api/v1/audit/page", params, { key: "audit" });
  const page = list.data as AuditPage | undefined;

  async function exportCsv() {
    setExporting(true);
    try {
      await download(`/api/v1/audit/export.csv${toQuery(params)}`, "audit-log.csv");
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setExporting(false);
    }
  }

  const href = viewing && entityHref(viewing.entityType, viewing.entityId);
  return (
    <>
      <PageHeader
        title={t("Audit log")}
        description={t("Every change made in this company, who made it and when. Entries can't be edited or deleted.")}
        actions={
          <>
            <button type="button" className="btn" disabled={exporting} onClick={() => void exportCsv()}>
              <Download size={16} aria-hidden="true" /> {t("Export CSV")}
            </button>
            <button type="button" className="btn" onClick={() => window.print()}>
              <Printer size={16} aria-hidden="true" /> {t("Print")}
            </button>
          </>
        }
      />
      <div className="filter-bar no-print">
        <label className="field">
          <span className="field-label">{t("Person")}</span>
          <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">{t("Everyone")}</option>
            {(page?.users ?? []).map((u) => (
              <option key={u} value={u}>{who(u)}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{t("Date")}</span>
          <select className="input" value={range} onChange={(e) => setRange(e.target.value as Range)}>
            {RANGES.map((r) => (
              <option key={r} value={r}>{t(r)}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">{t("Kind of record")}</span>
          <select className="input" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            <option value="">{t("All records")}</option>
            {(page?.entityTypes ?? []).map((k) => (
              <option key={k} value={k}>{humanize(entityTypeLabel(k))}</option>
            ))}
          </select>
        </label>
      </div>
      <Loadable resource={list}>
        {() =>
          list.rows.length === 0 ? (
            <div className="panel">
              <EmptyState title={t("Nothing was recorded for this choice")} body={t("Choose another date, person or kind of record.")} />
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t("When")}</th>
                      <th>{t("Person")}</th>
                      <th>{t("What happened")}</th>
                      <th className="hide-sm">{t("Record")}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {list.rows.map((e) => (
                      <tr key={e.id}>
                        <td className="nowrap">{dateTime(e.createdAt)}</td>
                        <td>{who(e.erpUserId)}</td>
                        <td><Badge tone="neutral">{humanize(e.action)}</Badge></td>
                        <td className="hide-sm">{humanize(entityTypeLabel(e.entityType))}</td>
                        <td className="num">
                          <button type="button" className="btn btn-sm" onClick={() => setViewing(e)}>{t("View")}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={list.page} pageSize={list.pageSize} total={list.total} onPage={list.setPage} onPageSize={list.setPageSize} />
            </>
          )
        }
      </Loadable>
      {viewing && (
        <Drawer wide title={`${humanize(viewing.action)}: ${humanize(entityTypeLabel(viewing.entityType))}`} subtitle={`${dateTime(viewing.createdAt)} · ${who(viewing.erpUserId)}`} onClose={() => setViewing(null)}>
          {href && <p><Link to={href}>{t("Open the record")}</Link></p>}
          <Changes event={viewing} />
          {viewing.ipAddress && <p className="muted small">{t("Made from address {ip}", { ip: viewing.ipAddress })}</p>}
        </Drawer>
      )}
    </>
  );
}
