import { CircleAlert, CircleCheck, FileText, LoaderCircle } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { accountingUrl } from "./lib/config";
import { amount as show, date } from "./lib/format";
import { loadInvoice, loadPayment, type PayableInvoice, type PaymentState, startPayment } from "./lib/pay";

const POLL_MS = 4000;
const PHONE = /^(\+?25)?07[2389]\d{7}$/;

/** What a customer sees after opening an invoice's pay link. No sign-in, and nothing here but that one invoice. */
export function PayInvoice({ token }: { token: string }) {
  const [invoice, setInvoice] = useState<PayableInvoice | null>(null);
  const [payment, setPayment] = useState<PaymentState | null>(null);
  const [problem, setProblem] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [errors, setErrors] = useState<{ phone?: string; amount?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function load() {
    setProblem("");
    try {
      const found = await loadInvoice(token);
      setInvoice(found);
      setAmount(String(found.payable || ""));
      if (found.latest?.state === "WAITING") setPayment(found.latest);
    } catch (e) {
      setProblem((e as Error).message);
    }
  }
  useEffect(() => {
    document.title = "Pay an invoice";
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const waitingFor = payment?.state === "WAITING" ? payment.id : null;
  useEffect(() => {
    if (!waitingFor) return;
    const timer = window.setInterval(() => void loadPayment(token, waitingFor).then(setPayment).catch(() => undefined), POLL_MS);
    return () => window.clearInterval(timer);
  }, [token, waitingFor]);

  async function pay(e: FormEvent) {
    e.preventDefault();
    if (running.current || !invoice) return;
    const number = phone.replace(/[\s-]/g, "");
    const n = Number(amount.replace(/[,\s]/g, ""));
    const found = {
      phone: PHONE.test(number) ? undefined : "Enter an MTN or Airtel number, such as 0788123456",
      amount: !Number.isInteger(n) || n < invoice.minimum ? `Enter whole francs, at least RWF ${show(invoice.minimum)}` : n > invoice.payable ? `RWF ${show(invoice.payable)} is owed` : undefined,
    };
    setErrors(found);
    if (found.phone || found.amount) return;
    running.current = true;
    setBusy(true);
    try {
      setPayment(await startPayment(token, number, n));
    } catch (err) {
      const [, field, text] = /^(phone|amount): (.*)$/.exec((err as Error).message) ?? [];
      setErrors(field ? { [field]: text } : { form: (err as Error).message });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function again() {
    setPayment(null);
    void load();
  }

  return (
    <main className="pay-page">
      <div className="pay-card">
        {problem ? (
          <>
            <h1>This page can't be opened</h1>
            <p className="muted">{problem}</p>
            <button type="button" className="btn" onClick={() => void load()}>Try again</button>
          </>
        ) : !invoice ? (
          <p className="muted" role="status"><LoaderCircle size={16} className="spin" aria-hidden="true" /> Loading the invoice…</p>
        ) : (
          <>
            <p className="muted">{invoice.business}</p>
            <h1>Invoice {invoice.invoiceNumber}</h1>
            <dl className="pay-facts">
              <div><dt>Total</dt><dd>{invoice.currency} {show(invoice.total)}</dd></div>
              <div><dt>Due</dt><dd>{date(invoice.dueDate)}</dd></div>
              <div className="pay-owed"><dt>Still to pay</dt><dd>{invoice.currency} {show(payment?.state === "PAID" ? Math.max(0, invoice.balance - payment.amount) : invoice.balance)}</dd></div>
            </dl>
            <a className="ee-link-btn" href={accountingUrl(new URL(invoice.invoiceUrl, window.location.origin).pathname)} target="_blank" rel="noreferrer"><FileText size={14} aria-hidden="true" /> See the invoice</a>
            <div aria-live="polite">
              {payment?.state === "WAITING" ? (
                <div className="notice info pay-state">
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                  <div><strong>Approve the payment on your phone</strong><p>We asked {payment.phone} for RWF {show(payment.amount)}. Enter your mobile money PIN there. This page changes once it is paid.</p></div>
                </div>
              ) : payment?.state === "PAID" ? (
                <div className="notice info pay-state">
                  <CircleCheck size={18} aria-hidden="true" />
                  <div><strong>Paid. Thank you</strong><p>{invoice.business} has received RWF {show(payment.amount)}.</p></div>
                </div>
              ) : payment ? (
                <div className="notice error pay-state">
                  <CircleAlert size={18} aria-hidden="true" />
                  <div>
                    <strong>{payment.state === "FAILED" ? "The payment didn't go through" : "We haven't heard back about this payment"}</strong>
                    <p>{payment.state === "FAILED" ? "Nothing was recorded as paid. You can try again." : "If money left your phone, don't pay again: it will be recorded when the network confirms it. Otherwise you can try again."}</p>
                    <button type="button" className="btn btn-sm" onClick={again}>Try again</button>
                  </div>
                </div>
              ) : null}
            </div>
            {!payment && invoice.payable > 0 ? (
              <form onSubmit={(e) => void pay(e)} noValidate className="pay-form">
                {errors.form && <p className="text-negative" role="alert">{errors.form}</p>}
                <label className="field">
                  <span className="field-label">Mobile money number</span>
                  <input className="input input-lg" type="tel" inputMode="tel" autoComplete="tel" placeholder="0788123456" value={phone} aria-invalid={Boolean(errors.phone)} aria-describedby="pay-phone-note" onChange={(e) => setPhone(e.target.value)} />
                  <span id="pay-phone-note" className={errors.phone ? "field-error" : "field-hint"}>{errors.phone ?? "MTN or Airtel"}</span>
                </label>
                <label className="field">
                  <span className="field-label">Amount (RWF)</span>
                  <input className="input input-lg num" inputMode="numeric" value={amount} aria-invalid={Boolean(errors.amount)} aria-describedby="pay-amount-note" onChange={(e) => setAmount(e.target.value)} />
                  <span id="pay-amount-note" className={errors.amount ? "field-error" : "field-hint"}>{errors.amount ?? "You can pay part of it now"}</span>
                </label>
                <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? "Asking your phone…" : "Pay with mobile money"}</button>
              </form>
            ) : null}
            {!payment && !invoice.payable ? <p className="notice info">{invoice.balance > 0 ? `This invoice can't be paid here. Contact ${invoice.business} to pay it.` : "This invoice is fully paid."}</p> : null}
          </>
        )}
      </div>
      <p className="muted small">This page shows an invoice. It isn't an RRA receipt.</p>
    </main>
  );
}
