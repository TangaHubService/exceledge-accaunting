import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { amount, date } from "../lib/format";
import { useT } from "../lib/i18n";
import { useResource, useSession } from "../lib/session";
import { OpenLink } from "./OpenLink";
import { Badge, Loadable } from "./ui";

export type DocumentKind =
  | "INVOICE" | "PAYMENT" | "CREDIT_NOTE" | "DEBIT_NOTE" | "DEPOSIT" | "REFUND"
  | "BILL" | "BILL_PAYMENT" | "SUPPLIER_CREDIT" | "SUPPLIER_DEBIT_NOTE" | "ADVANCE"
  | "EXPENSE" | "BANK" | "GOODS_RECEIVED" | "STOCK_ADJUSTMENT" | "ASSET" | "TAX_PAYMENT";

type Entry = { id: string; number: string; date: string; description: string | null; status: string; currency: string; total: number; lines: Array<{ code: string; name: string; debit: number; credit: number }> };

/** What a document did to the books: every journal it made, with its stock cost and reversals. Loaded when opened. */
export function BookEntries({ kind, id }: { kind: DocumentKind; id: string }) {
  const t = useT();
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const entries = useResource<Entry[]>(open ? `/api/v1/journals/for/${kind}/${id}` : null);
  if (!can("journal:view")) return null;
  return (
    <section className="book-entries">
      <button type="button" className="book-entries-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
        {t("Entries in the books")}
      </button>
      {open && (
        <Loadable resource={entries}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="muted small">{t("This document has not posted anything.")}</p>
            ) : (
              rows.map((j) => (
                <div key={j.id} className="table-wrap">
                  <table className="table fit-sm">
                    <thead>
                      <tr>
                        <th>
                          <OpenLink to={`JOURNAL:${j.id}`}>{j.number}</OpenLink> · {date(j.date)} {j.status === "REVERSED" && <Badge>{t("Reversed")}</Badge>}
                          {j.description && <span className="sub">{j.description}</span>}
                        </th>
                        <th className="num">{t("Debit")}</th>
                        <th className="num">{t("Credit")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {j.lines.map((l, i) => (
                        <tr key={i}>
                          <td>
                            <span className="mono muted">{l.code}</span> {l.name}
                          </td>
                          <td className="num">{l.debit ? amount(l.debit, 2) : ""}</td>
                          <td className="num">{l.credit ? amount(l.credit, 2) : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))
            )
          }
        </Loadable>
      )}
    </section>
  );
}
