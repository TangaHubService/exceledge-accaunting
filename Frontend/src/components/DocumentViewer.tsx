import { usePartyCurrency } from "../lib/company";
import { EXPENSE_STATUS, PAYMENT_MODE_LABELS } from "../lib/expense";
import { amount, date } from "../lib/format";
import { navigate, setQueryParam, useLocation } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import type { Expense, ExpenseStatus } from "../lib/types";
import { AdjustmentPanel, SalesPanel, SupplierPanel } from "../pages/DocumentLists";
import { JournalDrawer } from "../pages/Journals";
import { AttachmentsPanel } from "./AttachmentsPanel";
import { TransactionDrawer } from "./BankingForms";
import { BookEntries } from "./BookEntries";
import { SummaryRows } from "./forms";
import { openHref } from "./OpenLink";
import { Badge, Drawer, Loadable } from "./ui";

/** Names used by the lists' own panels, for the kinds that are called something else in the books. */
const SUPPLIER: Record<string, string> = { BILL: "BILL", PURCHASE_ORDER: "PURCHASE_ORDER", BILL_PAYMENT: "BILL_PAYMENT", SUPPLIER_CREDIT: "CREDIT_NOTE", SUPPLIER_DEBIT_NOTE: "DEBIT_NOTE", ADVANCE: "ADVANCE", GOODS_RECEIVED: "ITEM_RECEIPT" };
const SALES = ["INVOICE", "PAYMENT", "CREDIT_NOTE", "DEBIT_NOTE", "DEPOSIT", "REFUND", "ESTIMATE", "PROPOSAL", "SALES_ORDER", "DELAYED_CHARGE", "DELAYED_CREDIT"];

/** Shows the document in `?open=KIND:id` over whatever page is open, so any number in a report leads to what made it. */
export function DocumentViewer() {
  const { path, query } = useLocation();
  const { can } = useSession();
  const open = query.get("open");
  if (!open) return null;
  const [kind = "", id = ""] = open.split(":");
  const close = () => setQueryParam("open", null);
  const go = (to: string) => navigate(openHref(to, path, query), { keepScroll: true });
  const done = { close, changed: () => undefined };
  if (!id) return null;
  if (kind === "JOURNAL" && can("journal:view")) return <JournalDrawer key={id} id={id} onClose={close} />;
  if (SALES.includes(kind) && can("ar:view")) return <SalesPanel key={open} within row={{ kind, id }} done={{ ...done, open: (r) => go(`${r.kind}:${r.id}`) }} />;
  if (SUPPLIER[kind] && can("ap:view")) {
    const named = (listKind: string) => Object.keys(SUPPLIER).find((k) => SUPPLIER[k] === listKind) ?? listKind;
    return <SupplierPanel key={open} within row={{ kind: SUPPLIER[kind], id }} done={{ ...done, open: (r) => go(`${named(r.kind)}:${r.id}`) }} />;
  }
  if (kind === "EXPENSE" && can("expense:view")) return <ExpensePanel key={id} id={id} onClose={close} />;
  if (kind === "BANK" && can("bank:view")) return <TransactionDrawer key={id} id={id} onClose={close} onChanged={done.changed} />;
  if (kind === "STOCK_ADJUSTMENT" && can("inventory:view")) return <AdjustmentPanel key={id} id={id} onClose={close} />;
  return (
    <Drawer title="This can't be opened" onClose={close}>
      <p className="muted">The link is wrong, or you don't have permission to see this document.</p>
    </Drawer>
  );
}

type ExpenseDetail = Expense & { currencyCode: string; expenseAccount: string | { code: string; name: string } | null; reference: string | null; paymentMethod: string | null };

export function ExpensePanel({ id, onClose }: { id: string; onClose: () => void }) {
  const res = useResource<ExpenseDetail>(`/api/v1/expenses/${id}`);
  const e = res.data;
  const currency = usePartyCurrency(e?.currencyCode);
  const status = e && EXPENSE_STATUS[e.status as ExpenseStatus];
  return (
    <Drawer title={e ? `Expense ${e.number}` : "Expense"} subtitle={e && `${e.payeeName || e.employeeName || e.categoryName} · ${date(e.expenseDate)}`} onClose={onClose}>
      <Loadable resource={res}>
        {(x) => (
          <>
            {status && <Badge tone={status.tone}>{status.label}</Badge>}
            {x.rejectionReason && <p className="notice-inline">Rejected: {x.rejectionReason}</p>}
            {x.description && <p className="small">{x.description}</p>}
            <SummaryRows
              rows={[
                ["Category", x.categoryName],
                ["How paid", PAYMENT_MODE_LABELS[x.paymentMode]],
                ...(x.reference ? ([["Reference", x.reference]] as Array<[string, string]>) : []),
                ["Amount before tax", amount(x.netAmount, 2)],
                ["Tax", amount(x.taxAmount, 2)],
                [`Total (${currency})`, amount(x.grossAmount, 2), true],
              ]}
            />
            <AttachmentsPanel entityType="Expense" entityId={x.id} title="Receipt and other files" />
            <BookEntries kind="EXPENSE" id={x.id} />
          </>
        )}
      </Loadable>
    </Drawer>
  );
}
