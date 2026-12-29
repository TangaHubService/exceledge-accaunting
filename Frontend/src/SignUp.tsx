import { ArrowRight, Check, CircleAlert, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { confirmCode, createAccount, createBusiness, resendCode, signInToErp, hasOrganization } from "./lib/erp-account";
import { erpLinks } from "./lib/config";
import { newBusinessSchema, signUpCodeSchema, signUpSchema, useYupForm } from "./lib/validation";
import { rememberEmail } from "./lib/session";

/** Sign-up left half way: the email still needs its code, or the account has no business yet. */
export type Unfinished = { step: "code" | "business"; email: string; password: string };
type Step = "account" | "code" | "business";

const STEPS: Array<[Step, string]> = [["account", "Your account"], ["code", "Confirm email"], ["business", "Your business"]];
const TYPES = [
  ["RETAIL_SHOP", "Shop"], ["GROCERY_STORE", "Grocery"], ["HARDWARE_STORE", "Hardware"], ["PHARMACY", "Pharmacy"], ["RESTAURANT", "Restaurant or bar"],
  ["BAKERY", "Bakery"], ["CLOTHING_STORE", "Clothing"], ["ELECTRONICS_STORE", "Electronics"], ["OTHER", "Services or something else"],
];

function Row({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className={`field ${error ? "has-error" : ""}`}>
      <label className="field-label" htmlFor={id}>{label}</label>
      {children}
      {error ? <span className="field-error" id={`${id}-note`} role="alert">{error}</span> : hint ? <span className="field-hint" id={`${id}-note`}>{hint}</span> : null}
    </div>
  );
}

export function SignUp({ start, onSignedIn, onCancel }: { start?: Unfinished; onSignedIn: (token: string, remember: boolean, refreshToken?: string) => void; onCancel: () => void }) {
  const [step, setStep] = useState<Step>(start?.step ?? "account");
  const [account, setAccount] = useState({ name: "", email: start?.email ?? "", phone: "", password: start?.password ?? "", agree: false });
  const [code, setCode] = useState({ code: "" });
  const [business, setBusiness] = useState({ name: "", businessType: "", address: "", phone: "", email: start?.email ?? "" });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const a = useYupForm(signUpSchema, account, setAccount);
  const c = useYupForm(signUpCodeSchema, code, setCode);
  const b = useYupForm(newBusinessSchema, business, setBusiness);
  const login = { email: account.email.trim(), password: account.password };

  // Set at once, unlike state, so a double click can't send the form twice while it is being checked.
  const running = useRef(false);
  async function run(work: () => Promise<void>, check?: () => Promise<boolean>) {
    if (running.current) return;
    running.current = true;
    try {
      if (check && !(await check())) return;
      setBusy(true);
      setError("");
      setNote("");
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function submitAccount(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await createAccount({ name: account.name.trim(), email: login.email, phone: account.phone.trim() || undefined, password: account.password });
      setBusiness((v) => ({ ...v, email: login.email, phone: account.phone.trim() }));
      setStep("code");
    }, a.validate);
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      await confirmCode(code.code.trim());
      setStep("business");
      // Someone invited to a business before already has one to open.
      const session = await signInToErp(login.email, login.password);
      if (hasOrganization(session.token)) onSignedIn(session.token, true, session.refreshToken);
    }, c.validate);
  }

  async function submitBusiness(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const session = await createBusiness(login, { name: business.name.trim(), businessType: business.businessType, address: business.address.trim(), phone: business.phone.trim() || undefined, email: business.email.trim() });
      rememberEmail(login.email);
      window.history.replaceState(null, "", "/setup");
      onSignedIn(session.token, true, session.refreshToken);
    }, b.validate);
  }

  const at = STEPS.findIndex(([key]) => key === step);
  const field = (form: { showError: (k: never) => string | undefined }, key: string) => form.showError(key as never);
  const describe = (id: string, err?: string, hint?: boolean) => ({ id, className: "input input-lg", "aria-invalid": Boolean(err), "aria-describedby": err || hint ? `${id}-note` : undefined });
  const submitButton = (label: string, working: string) => (
    <button type="submit" className="btn btn-primary btn-lg ee-signin-submit" disabled={busy}>
      {busy && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
      {busy ? working : label}
      {!busy && <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />}
    </button>
  );
  const problem = (
    <>
      {error && <div className="signin-error" role="alert"><CircleAlert size={16} aria-hidden="true" /><span>{error}</span></div>}
      {note && <div className="notice info" role="status">{note}</div>}
    </>
  );

  return (
    <div className="ee-signin">
      <aside className="ee-signin-hero">
        <div className="ee-signin-hero-brand">
          <img src="/logo.jpeg" alt="" className="ee-signin-hero-logo" />
          <div>
            <div className="ee-signin-hero-name">Excel Edge Accounting</div>
            <div className="ee-signin-hero-tag">Your books, ready today.</div>
          </div>
        </div>
        <div className="ee-signin-hero-copy">
          <h1>Start your books in <span>three steps</span>.</h1>
          <p>Invoices, bills, stock, bank and VAT in one place, made for businesses in Rwanda.</p>
        </div>
        <p className="ee-signin-hero-copy-foot">© {new Date().getFullYear()} Excel Edge CPA</p>
      </aside>
      <main className="ee-signin-panel">
        <div className="ee-signin-form-wrap ee-accept-wrap">
          <ol className="ee-accept-steps" aria-label="Progress">
            {STEPS.map(([key, label], i) => (
              <li key={key} className={i < at ? "done" : i === at ? "current" : undefined} aria-current={i === at ? "step" : undefined}>
                <span className="ee-accept-step-dot">{i < at ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : i + 1}</span>
                {label}
              </li>
            ))}
          </ol>

          {step === "account" && (
            <>
              <h2>Create your account</h2>
              <p className="ee-signin-lead">One account opens Accounting and the rest of Excel Edge.</p>
              <form onSubmit={(e) => void submitAccount(e)} noValidate className="ee-signin-form">
                <Row id="su-name" label="Full name" error={field(a, "name")}>
                  <input {...describe("su-name", field(a, "name"))} value={account.name} autoComplete="name" autoFocus onChange={(e) => a.setField("name", e.target.value)} onBlur={() => a.blurField("name")} />
                </Row>
                <Row id="su-email" label="Email address" error={field(a, "email")} hint="We send a code here to confirm it's yours.">
                  <input {...describe("su-email", field(a, "email"), true)} type="email" value={account.email} autoComplete="username" onChange={(e) => a.setField("email", e.target.value)} onBlur={() => a.blurField("email")} />
                </Row>
                <Row id="su-phone" label="Phone (optional)" error={field(a, "phone")}>
                  <input {...describe("su-phone", field(a, "phone"))} type="tel" value={account.phone} autoComplete="tel" onChange={(e) => a.setField("phone", e.target.value)} onBlur={() => a.blurField("phone")} />
                </Row>
                <Row id="su-password" label="Password" error={field(a, "password")} hint="At least 8 characters, with a letter and a number.">
                  <span className="ee-signin-affix">
                    <input {...describe("su-password", field(a, "password"), true)} type={shown ? "text" : "password"} value={account.password} autoComplete="new-password" onChange={(e) => a.setField("password", e.target.value)} onBlur={() => a.blurField("password")} />
                    <button type="button" className="icon-button" onClick={() => setShown((s) => !s)} aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown}>{shown ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button>
                  </span>
                </Row>
                <div className={`field ${field(a, "agree") ? "has-error" : ""}`}>
                  <label className="check"><input type="checkbox" checked={account.agree} onChange={(e) => a.setField("agree", e.target.checked)} /> <span>I agree to the <a href={erpLinks.home} target="_blank" rel="noreferrer">terms and privacy policy</a></span></label>
                  {field(a, "agree") && <span className="field-error" role="alert">{field(a, "agree")}</span>}
                </div>
                {problem}
                {submitButton("Create account", "Creating…")}
              </form>
            </>
          )}

          {step === "code" && (
            <>
              <h2>Check your email</h2>
              <p className="ee-signin-lead">Enter the 6-digit code sent to {login.email}. It works for 24 hours.</p>
              <form onSubmit={(e) => void submitCode(e)} noValidate className="ee-signin-form">
                <Row id="su-code" label="Code" error={field(c, "code")}>
                  <input {...describe("su-code", field(c, "code"))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code.code} onChange={(e) => c.setField("code", e.target.value.replace(/\D/g, ""))} onBlur={() => c.blurField("code")} />
                </Row>
                {problem}
                {submitButton("Confirm email", "Checking…")}
                <button type="button" className="btn btn-lg" disabled={busy} onClick={() => void run(async () => { await resendCode(login.email); setNote("A new code is on its way. Use the newest one."); })}>Send a new code</button>
              </form>
            </>
          )}

          {step === "business" && (
            <>
              <h2>About your business</h2>
              <p className="ee-signin-lead">You can change all of this later.</p>
              <form onSubmit={(e) => void submitBusiness(e)} noValidate className="ee-signin-form">
                <Row id="su-business" label="Business name" error={field(b, "name")}>
                  <input {...describe("su-business", field(b, "name"))} autoFocus autoComplete="organization" value={business.name} onChange={(e) => b.setField("name", e.target.value)} onBlur={() => b.blurField("name")} />
                </Row>
                <Row id="su-type" label="Kind of business" error={field(b, "businessType")}>
                  <select {...describe("su-type", field(b, "businessType"))} value={business.businessType} onChange={(e) => b.setField("businessType", e.target.value)} onBlur={() => b.blurField("businessType")}>
                    <option value="">Choose</option>
                    {TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </Row>
                <Row id="su-address" label="Address" error={field(b, "address")}>
                  <input {...describe("su-address", field(b, "address"))} autoComplete="street-address" placeholder="KG 11 Ave, Kigali" value={business.address} onChange={(e) => b.setField("address", e.target.value)} onBlur={() => b.blurField("address")} />
                </Row>
                <Row id="su-bphone" label="Business phone (optional)" error={field(b, "phone")}>
                  <input {...describe("su-bphone", field(b, "phone"))} type="tel" value={business.phone} onChange={(e) => b.setField("phone", e.target.value)} onBlur={() => b.blurField("phone")} />
                </Row>
                <Row id="su-bemail" label="Business email" error={field(b, "email")}>
                  <input {...describe("su-bemail", field(b, "email"))} type="email" value={business.email} onChange={(e) => b.setField("email", e.target.value)} onBlur={() => b.blurField("email")} />
                </Row>
                {problem}
                {submitButton("Open my books", "Opening…")}
              </form>
            </>
          )}

          <div className="ee-signin-new">
            <p>Already have an account?</p>
            <button type="button" className="ee-signin-create" onClick={onCancel}>Sign in</button>
          </div>
        </div>
      </main>
    </div>
  );
}
