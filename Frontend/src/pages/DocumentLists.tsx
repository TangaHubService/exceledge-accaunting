import { useState } from "react";
import { PaymentForm, ReversePaymentForm, VoidBillForm, VoidReceiptForm } from "../components/ApForms";
import { BookEntries } from "../components/BookEntries";
import { useFeedback } from "../components/feedback";
import { MatchWorkspace } from "../components/MatchWorkspace";
import { StatementImportForm } from "../components/BankingForms";
import { ApplySupplierCreditsDrawer } from "../components/suppliers/ApplySupplierCreditsDrawer";
import { BillDrawer, PurchaseOrderDrawer, SupplierTxnDrawer } from "../components/suppliers/SupplierTxnDrawers";
import { Badge, Drawer, EmptyState, Loadable, PageHeader } from "../components/ui";
import { accountSubtitle, hasStatement, useFinancialAccounts } from "../lib/banking";
import { PartyCurrency } from "../lib/company";
import { amount, date, money } from "../lib/format";
import { useT } from "../lib/i18n";
import { type ListPageData, type ListRow, statusOf } from "../lib/lists";
import { usePreferences } from "../lib/preferences";
import { Link, navigate, setQueryParam, useLocation } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import type { ApBill, ApPayment, ArRefundSources, CustomerPostingType, FinancialAccount, Supplier } from "../lib/types";
import { CommercialDrawer, TxnDrawer } from "./CustomerDetail";
import { InvoiceDrawer } from "./Invoices";
import { type OpenRow, TransactionList } from "./TransactionList";

type Done = { close: () => void; changed: () => void; open: (row: OpenRow) => void };

/* ── Sales ──────────────────────────────────────────────────────────────── */

/** `within`: opened over another page, so documents it leads to open there too instead of leaving the page. */
export function SalesPanel({ row, done, within }: { row: OpenRow; done: Done; within?: boolean }) {
  const { can, api } = useSession();
  const { confirm, toast } = useFeedback();
  const manage = can("ar:manage");
  const openInvoice = (id: string) => (within ? done.open({ kind: "INVOICE", id }) : navigate(`/invoices?show=all&view=${id}`));
  if (["ESTIMATE", "SALES_ORDER", "PROPOSAL", "DELAYED_CHARGE", "DELAYED_CREDIT"].includes(row.kind)) return <CommercialDrawer id={row.id} manage={manage} onClose={done.close} onOpenInvoice={openInvoice} onChanged={done.changed} />;
  if (row.kind === "SALES_RECEIPT" || row.kind === "INVOICE") return <InvoiceDrawer id={row.id} onClose={done.close} onChanged={done.changed} />;
  if (row.kind === "REFUND") return <RefundPanel id={row.id} onClose={done.close} />;
  const type = (row.kind === "WRITE_OFF" ? "CREDIT_NOTE" : row.kind) as Exclude<CustomerPostingType, "INVOICE">;
  return (
    <TxnDrawer
      type={type}
      id={row.id}
      onClose={done.close}
      onOpenInvoice={openInvoice}
      onReverse={
        manage
          ? async (d) => {
              if (!(await confirm({ title: `Reverse payment ${d.number}?`, body: `This adds ${amount(d.total)} back to what the customer owes and posts a reversing journal. It can't be undone.`, confirmLabel: "Reverse payment", danger: true }))) return;
              try {
                await api(`/api/v1/ar/receipts/${d.id}/reverse`, { method: "POST" });
                toast(`Payment ${d.number} reversed`);
                done.close();
                done.changed();
              } catch (e) {
                toast((e as Error).message, { error: true });
              }
            }
          : undefined
      }
    />
  );
}

function RefundPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const res = useResource<ArRefundSources>(`/api/v1/ar/refunds/${id}`);
  const d = res.data;
  return (
    <Drawer title={d ? `${t("Refund")} ${d.refundNumber}` : t("Refund")} subtitle={d && `${d.customerName} · ${date(d.refundDate)}`} onClose={onClose}>
      <Loadable resource={res}>
        {(r) => (
          <>
            <dl className="report-summary">
              <div>
                <dt>{t("Paid back")}</dt>
                <dd>{amount(r.amount, 2)}</dd>
              </div>
              <div>
                <dt>{t("From")}</dt>
                <dd>{r.accountName}</dd>
              </div>
            </dl>
            {r.description && <p className="small">{r.description}</p>}
            <h3 className="cust-subhead">{t("Credit it used")}</h3>
            <ul className="cust-mini">
              {r.sources.map((s) => (
                <li key={s.sourceId}>
                  <button type="button" onClick={() => navigate(s.source === "PAYMENT" ? `/sales/payments?view=PAYMENT:${s.sourceId}` : `/sales/credits?view=CREDIT_NOTE:${s.sourceId}`)}>
                    <span className="cust-mini-main strong">
                      {t(s.source === "PAYMENT" ? "Payment" : "Credit note")} {s.number}
                    </span>
                    <span className="num strong">{amount(s.amount, 2)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <BookEntries kind="REFUND" id={id} />
          </>
        )}
      </Loadable>
    </Drawer>
  );
}

const salesPanel = (row: OpenRow, done: Done) => <SalesPanel row={row} done={done} />;

export function EstimatesPage() {
  const manage = useSession().can("ar:manage");
  return (
    <TransactionList
      list="estimates"
      title="Estimates"
      description="Prices you have offered and orders customers have placed. None of these change what a customer owes until you invoice them."
      create={{ label: "New estimate", to: "/sales/estimate/new", allowed: manage }}
      more={[
        { label: "New sales order", to: "/sales/sales-order/new", allowed: manage },
        { label: "New proposal", to: "/sales/proposal", allowed: manage },
      ]}
      empty={{ title: "No estimates yet", body: "Send a customer a price first, then turn it into an invoice when they agree." }}
      panel={salesPanel}
    />
  );
}

export function SalesReceiptsPage() {
  return (
    <TransactionList
      list="sales-receipts"
      title="Sales receipts"
      description="Sales paid on the spot. These are your own records, not RRA receipts."
      create={{ label: "New sales receipt", to: "/sales/sales-receipt/new", allowed: useSession().can("ar:manage") }}
      empty={{ title: "No sales receipts yet", body: "Use one when a customer pays at the moment you sell." }}
      panel={salesPanel}
    />
  );
}

export function PaymentsReceivedPage() {
  return (
    <TransactionList
      list="payments-received"
      title="Payments received"
      description="Money customers have paid you, and what has not yet been used on an invoice."
      create={{ label: "Receive a payment", to: "/sales/receive-payment/new", allowed: useSession().can("ar:manage") }}
      empty={{ title: "No payments yet", body: "When a customer pays an invoice, record it here." }}
      panel={salesPanel}
    />
  );
}

export function CustomerCreditsPage() {
  const manage = useSession().can("ar:manage");
  return (
    <TransactionList
      list="customer-credits"
      title="Credit notes and refunds"
      description="Amounts taken off what customers owe, and money paid back to them."
      create={{ label: "New credit note", to: "/sales/credit-note/new", allowed: manage }}
      more={[{ label: "New refund", to: "/sales/refund-receipt/new", allowed: manage }]}
      empty={{ title: "No credit notes or refunds yet", body: "Use a credit note when goods come back or a price was wrong." }}
      panel={salesPanel}
    />
  );
}

export function UnbilledPage() {
  const manage = useSession().can("ar:manage");
  const expenses = usePreferences("expenses-bills", { byCustomer: false, billable: false });
  const time = usePreferences("time-sheet", { billable: false });
  const off = expenses.loaded && time.loaded && !time.values.billable && !(expenses.values.byCustomer && expenses.values.billable);
  const t = useT();
  return (
    <TransactionList
      list="unbilled"
      title="Unbilled time and costs"
      description="Work and costs you can still charge to customers. Choose a row to see it, or invoice the customer."
      create={{ label: "New delayed charge", to: "/sales/delayed-charge/new", allowed: manage }}
      more={[{ label: "New delayed credit", to: "/sales/delayed-credit/new", allowed: manage }]}
      empty={{ title: "Nothing left to bill", body: "Billable time, billable costs and delayed charges wait here until you invoice them." }}
      onRow={(r: ListRow) => {
        if (r.kind.startsWith("DELAYED")) setQueryParam("view", `${r.kind}:${r.id}`);
        else if (r.partyId) navigate(`/customers/${r.partyId}`);
      }}
      action={{ label: "Invoice", show: (r) => manage && Boolean(r.partyId) && r.kind !== "DELAYED_CREDIT", run: (r) => navigate(`/sales/invoice/new?customer=${r.partyId}`) }}
      panel={salesPanel}
    >
      {() =>
        off && (
          <p className="notice-inline list-note">
            {t("Billable time and billable costs are switched off, so only delayed charges show here.")} <Link to="/settings/time">{t("Time settings")}</Link> · <Link to="/settings/expenses">{t("Expense settings")}</Link>
          </p>
        )
      }
    </TransactionList>
  );
}

/* ── Purchases ──────────────────────────────────────────────────────────── */

type SupplierDialog = { kind: "pay"; supplier: Supplier; billId?: string } | { kind: "void"; bill: ApBill } | { kind: "receipt"; receipt: { id: string; number: string; date: string } } | { kind: "reverse"; payment: ApPayment } | { kind: "apply"; supplierId: string; source: string };

export function SupplierPanel({ row, done, within }: { row: OpenRow; done: Done; within?: boolean }) {
  const { can, api } = useSession();
  const { toast } = useFeedback();
  const manage = can("ap:manage");
  const [dialog, setDialog] = useState<SupplierDialog | null>(null);
  const goTo = (kind: string, id: string) => {
    if (within) return done.open({ kind: kind === "PAYMENT" ? "BILL_PAYMENT" : kind, id });
    const page = { BILL: "/bills", PURCHASE_ORDER: "/purchases/orders", ITEM_RECEIPT: "/purchases/received", PAYMENT: "/supplier-payments", CREDIT_NOTE: "/purchases/credits" }[kind];
    if (page) navigate(`${page}?tab=all&view=${kind === "PAYMENT" ? "BILL_PAYMENT" : kind}:${id}`);
  };
  const saved = () => {
    setDialog(null);
    done.close();
    done.changed();
  };
  const close = () => setDialog(null);
  async function withSupplier(path: string, then: (s: Supplier) => void) {
    try {
      const d = await api<{ supplierId?: string; supplier?: { id: string } }>(path);
      then(await api<Supplier>(`/api/v1/ap/suppliers/${d.supplierId ?? d.supplier!.id}`));
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  const forms = (
    <>
      {dialog?.kind === "pay" && <PaymentForm supplier={dialog.supplier} billId={dialog.billId} onClose={close} onSaved={saved} />}
      {dialog?.kind === "void" && <VoidBillForm bill={dialog.bill} onClose={close} onSaved={saved} />}
      {dialog?.kind === "receipt" && <VoidReceiptForm receipt={dialog.receipt} onClose={close} onSaved={saved} />}
      {dialog?.kind === "reverse" && <ReversePaymentForm payment={dialog.payment} onClose={close} onSaved={saved} />}
      {dialog?.kind === "apply" && <ApplySupplierCreditsDrawer supplierId={dialog.supplierId} initialSource={dialog.source} onClose={close} onSaved={saved} />}
    </>
  );
  if (row.kind === "BILL")
    return (
      <>
        <BillDrawer
          id={row.id}
          manage={manage}
          onClose={done.close}
          onPay={(billId) => void withSupplier(`/api/v1/ap/bills/${billId}`, (supplier) => setDialog({ kind: "pay", supplier, billId }))}
          onVoid={(bill) => setDialog({ kind: "void", bill })}
          onOpenPurchaseOrder={(id) => goTo("PURCHASE_ORDER", id)}
          onChanged={done.changed}
        />
        {forms}
      </>
    );
  if (row.kind === "PURCHASE_ORDER") return <PurchaseOrderDrawer id={row.id} manage={manage} canReceive={can("inventory:manage")} onClose={done.close} onOpenBill={(id) => goTo("BILL", id)} onChanged={done.changed} />;
  const type = row.kind === "BILL_PAYMENT" ? "PAYMENT" : row.kind === "ITEM_RECEIPT" || row.kind === "DEBIT_NOTE" || row.kind === "ADVANCE" ? row.kind : "CREDIT_NOTE";
  return (
    <>
      <SupplierTxnDrawer
        type={type}
        id={row.id}
        // Applying or refunding an advance is done on the supplier's page.
        manage={manage && type !== "ADVANCE"}
        onClose={done.close}
        onOpenBill={(id) => goTo("BILL", id)}
        onOpen={(r) => goTo(r.type, r.id)}
        onReverse={(payment) => setDialog({ kind: "reverse", payment })}
        onVoidReceipt={(receipt) => setDialog({ kind: "receipt", receipt })}
        onApplyAdvance={() => undefined}
        onRefundAdvance={() => undefined}
        onApplyCredit={(source) => void withSupplier(`/api/v1/ap/transactions/${type}/${row.id}`, (s) => setDialog({ kind: "apply", supplierId: s.id, source }))}
      />
      {forms}
    </>
  );
}
const supplierPanel = (row: OpenRow, done: Done) => <SupplierPanel key={`${row.kind}${row.id}`} row={row} done={done} />;

export function BillsPage() {
  const { can, api } = useSession();
  const { toast } = useFeedback();
  const manage = can("ap:manage");
  const [paying, setPaying] = useState<{ supplier: Supplier; billId: string } | null>(null);
  return (
    <TransactionList
      list="bills"
      title="Bills"
      description="What suppliers have charged you and when it is due."
      create={{ label: "New bill", to: "/expenses/bill/new", allowed: manage }}
      more={[{ label: "Pay several bills", to: "/expenses/pay-bills", allowed: manage }]}
      empty={{ title: "No unpaid bills", body: "Bills you enter wait here until you pay them." }}
      panel={supplierPanel}
      action={{
        label: "Pay",
        show: (r) => manage && r.open > 0,
        run: (r) =>
          void api<Supplier>(`/api/v1/ap/suppliers/${r.partyId}`)
            .then((supplier) => setPaying({ supplier, billId: r.id }))
            .catch((e: Error) => toast(e.message, { error: true })),
      }}
    >
      {(reload) =>
        paying && (
          <PartyCurrency value={paying.supplier.currency}>
            <PaymentForm
              supplier={paying.supplier}
              billId={paying.billId}
              onClose={() => setPaying(null)}
              onSaved={() => {
                setPaying(null);
                reload();
              }}
            />
          </PartyCurrency>
        )
      }
    </TransactionList>
  );
}

export function BillPaymentsPage() {
  return (
    <TransactionList
      list="bill-payments"
      title="Bill payments"
      description="Money you have paid to suppliers."
      create={{ label: "Pay bills", to: "/expenses/pay-bills", allowed: useSession().can("ap:manage") }}
      empty={{ title: "No payments yet", body: "Choose the bills to pay and they are recorded together." }}
      panel={supplierPanel}
    />
  );
}

export function PurchaseOrdersPage() {
  const { can } = useSession();
  return (
    <TransactionList
      list="purchase-orders"
      title="Purchase orders"
      description="What you have asked suppliers for. An order changes nothing in your accounts until the goods or the bill arrive."
      create={{ label: "New purchase order", to: "/expenses/purchase-order/new", allowed: can("ap:manage") }}
      empty={{ title: "No purchase orders yet", body: "Order goods or services in writing, then turn the order into a bill." }}
      panel={supplierPanel}
    />
  );
}

export function GoodsReceivedPage() {
  return (
    <TransactionList
      list="goods-received"
      title="Goods received"
      description="Goods that arrived before the supplier's bill."
      create={{ label: "Receive goods", to: "/expenses/item-receipt/new", allowed: useSession().can("inventory:manage") }}
      empty={{ title: "Nothing received yet", body: "Record goods when they arrive, even if the bill comes later." }}
      panel={supplierPanel}
    />
  );
}

export function SupplierCreditsPage() {
  return (
    <TransactionList
      list="supplier-credits"
      title="Supplier credits"
      description="Amounts suppliers have taken off what you owe."
      create={{ label: "New supplier credit", to: "/expenses/supplier-credit/new", allowed: useSession().can("ap:manage") }}
      empty={{ title: "No supplier credits yet", body: "Record one when you return goods or a supplier corrects a bill." }}
      panel={supplierPanel}
    />
  );
}

/* ── Stock ──────────────────────────────────────────────────────────────── */

type Adjustment = { id: string; number: string; type: string; status: string; adjustmentDate: string; reason: string; memo: string | null; value: string; journalId: string | null; lines: Array<{ id: string; item: { name: string; sku: string | null }; change: string; value: string }> };

export function AdjustmentPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const res = useResource<Adjustment>(`/api/v1/inventory/adjustments/${id}`);
  const a = res.data;
  const s = a && statusOf("stock-adjustments", { ...a, kind: a.type } as unknown as ListRow);
  return (
    <Drawer title={a ? `${t("Stock adjustment")} ${a.number}` : t("Stock adjustment")} subtitle={a && `${a.reason} · ${date(a.adjustmentDate)}`} onClose={onClose}>
      <Loadable resource={res}>
        {(r) => (
          <>
            {s && <Badge tone={s.tone}>{t(s.label)}</Badge>}
            {r.memo && <p className="small">{r.memo}</p>}
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("Product")}</th>
                    <th className="num">{t("Quantity")}</th>
                    <th className="num">{t("Value")}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.item.name}</td>
                      <td className="num">{r.type === "QUANTITY" ? amount(l.change, Number(l.change) % 1 ? 2 : 0) : "—"}</td>
                      <td className="num">{amount(l.value, 2)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>{t("Total")}</td>
                    <td className="num">{amount(r.value, 2)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <BookEntries kind="STOCK_ADJUSTMENT" id={r.id} />
          </>
        )}
      </Loadable>
    </Drawer>
  );
}

export function StockAdjustmentsPage() {
  return (
    <TransactionList
      list="stock-adjustments"
      title="Stock adjustments"
      description="Corrections to stock after a count, damage or loss."
      create={{ label: "New adjustment", to: "/inventory/adjustment/new", allowed: useSession().can("inventory:manage") }}
      empty={{ title: "No adjustments yet", body: "Use one when the count on the shelf is not what the books say." }}
      panel={(row, done) => <AdjustmentPanel id={row.id} onClose={done.close} />}
    />
  );
}

/* ── Banking ────────────────────────────────────────────────────────────── */

const withStatements = (accounts: FinancialAccount[]) => accounts.filter((a) => a.isActive && hasStatement(a.kind));

export function ImportStatementPage() {
  const t = useT();
  const accounts = useFinancialAccounts(true);
  const [into, setInto] = useState<FinancialAccount | null>(null);
  return (
    <>
      <PageHeader title={t("Import statement")} description={t("Choose the account, then the statement file from your bank or mobile money provider. Excel, CSV, OFX, QIF and CAMT files work.")} />
      <Loadable resource={accounts}>
        {(all) => {
          const rows = withStatements(all);
          if (!rows.length) return <EmptyState title={t("No bank accounts yet")} body={t("Add a bank or mobile money account first.")} action={<Link className="btn btn-primary" to="/banking">{t("Go to accounts")}</Link>} />;
          return (
            <ul className="pick-list">
              {rows.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setInto(a)}>
                    <span>
                      <strong>{a.name}</strong>
                      <small>{accountSubtitle(a)}</small>
                    </span>
                    <span>{money(a.balance, a.currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          );
        }}
      </Loadable>
      {into && <StatementImportForm account={into} onClose={() => setInto(null)} onSaved={() => navigate(`/banking/match?account=${into.id}`)} />}
    </>
  );
}

export function MatchTransactionsPage() {
  const t = useT();
  const { query } = useLocation();
  const { can } = useSession();
  const accounts = useFinancialAccounts(true);
  // Which accounts still have something to match.
  const waiting = useResource<ListPageData>("/api/v1/workspace/lists/to-match?pageSize=1");
  const asked = query.get("account");
  return (
    <>
      <PageHeader
        title={t("Match transactions")}
        description={t("Pair each line on your bank statement with the same money in your books.")}
        actions={can("bank:manage") && <Link className="btn" to="/banking/import">{t("Import statement")}</Link>}
      />
      <Loadable resource={accounts}>
        {(all) => {
          const rows = withStatements(all);
          const chosen = rows.find((a) => a.id === asked) ?? rows.find((a) => a.unmatchedStatementLines > 0) ?? rows[0];
          if (!chosen || (waiting.data && waiting.data.total === 0 && !asked)) return <EmptyState title={t("Nothing to match")} body={t("Import a statement and its lines appear here.")} />;
          return (
            <>
              <div className="tabs list-tabs" role="tablist" aria-label={t("Account")}>
                {rows.map((a) => (
                  <button key={a.id} type="button" role="tab" aria-selected={a.id === chosen.id} className={`tab ${a.id === chosen.id ? "on" : ""}`} onClick={() => setQueryParam("account", a.id)}>
                    {a.name} <span className="cust-tab-count">{a.unmatchedStatementLines}</span>
                  </button>
                ))}
              </div>
              <MatchWorkspace key={chosen.id} accountId={chosen.id} onChanged={accounts.reload} />
            </>
          );
        }}
      </Loadable>
    </>
  );
}
