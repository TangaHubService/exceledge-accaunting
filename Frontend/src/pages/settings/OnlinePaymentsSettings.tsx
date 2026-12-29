import { type FormEvent, useState } from "react";
import { useFeedback } from "../../components/feedback";
import { useSubmit } from "../../components/forms";
import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { Field, Loadable } from "../../components/ui";
import { useResource, useSession } from "../../lib/session";

type Connection = { available: boolean; connected: boolean; financialAccountId: string | null; clientIdEnding: string | null; webhookUrl: string | null };
type Account = { id: string; name: string; currency: string; isActive: boolean };

const PATH = "/api/v1/online-payments/connection";

export function OnlinePaymentsSettings() {
  const { api, can } = useSession();
  const { toast, confirm } = useFeedback();
  const res = useResource<Connection>(PATH);
  const accounts = useResource<Account[]>(can("bank:view") ? "/api/v1/banking/accounts" : null);
  const [replacing, setReplacing] = useState(false);
  const usable = (accounts.data ?? []).filter((a) => a.isActive && a.currency === "RWF");
  const manage = can("platform:manage");

  async function disconnect() {
    if (!(await confirm({ title: "Disconnect mobile money?", body: "Pay links stop working at once. Payments already received stay in the books.", confirmLabel: "Disconnect", danger: true }))) return;
    try {
      await api(PATH, { method: "DELETE" });
      toast("Mobile money disconnected");
      res.reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }
  async function moveTo(financialAccountId: string) {
    try {
      await api(PATH, { method: "PATCH", body: JSON.stringify({ financialAccountId }) });
      toast("New payments go into this account");
      res.reload();
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  return (
    <SettingsLayout title="Online payments" subtitle="Let customers pay an invoice from their phone with MTN or Airtel mobile money, through your own Paypack account.">
      <Loadable resource={res}>
        {(c) => (
          <section className="ee-settings-card">
            <header className="ee-settings-card-head">
              <h2>Mobile money</h2>
              <p>{c.connected ? "Connected. Invoices in RWF have a pay link, and each confirmed payment is recorded as a customer receipt." : "Customers get a pay link in the invoice email. Each confirmed payment is recorded as a customer receipt by itself."}</p>
            </header>
            {c.connected ? (
              <>
                <div className="ee-settings-row">
                  <div><div className="ee-settings-row-label">Paypack account</div><div className="ee-settings-hint">Client ID ending {c.clientIdEnding ?? "unknown"}</div></div>
                  {manage && <button type="button" className="ee-link-btn" onClick={() => setReplacing((v) => !v)}>{replacing ? "Keep these keys" : "Replace keys"}</button>}
                </div>
                <div className="ee-settings-row">
                  <div><div className="ee-settings-row-label">Money goes into</div><div className="ee-settings-hint">Paypack's fee is shown on each payment. Record it as an expense when you withdraw.</div></div>
                  <select className="ee-input-select ee-settings-field" aria-label="Money goes into" disabled={!manage} value={c.financialAccountId ?? ""} onChange={(e) => void moveTo(e.target.value)}>
                    {!usable.some((a) => a.id === c.financialAccountId) && <option value={c.financialAccountId ?? ""}>Another account</option>}
                    {usable.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
                <div className="ee-settings-row ee-settings-row-stack">
                  <div><div className="ee-settings-row-label">Address for Paypack's notifications</div><div className="ee-settings-hint">Paste this as the webhook address in your Paypack account, so payments show here straight away.</div></div>
                  <div className="pay-address">
                    <code>{c.webhookUrl}</code>
                    <button type="button" className="btn btn-sm" onClick={() => void navigator.clipboard.writeText(c.webhookUrl ?? "").then(() => toast("Address copied"), () => toast("Select the address and copy it", { error: true }))}>Copy</button>
                  </div>
                </div>
                {manage && <div className="ee-settings-row"><div className="ee-settings-hint">Stop taking payments through this account.</div><button type="button" className="btn btn-sm btn-danger" onClick={() => void disconnect()}>Disconnect</button></div>}
              </>
            ) : null}
            {!c.available ? (
              <p className="notice info">Not available yet. Your server needs an encryption key (FIELD_ENCRYPTION_KEY) before it can store payment keys safely.</p>
            ) : !manage && !c.connected ? (
              <p className="notice info">Not connected yet. An administrator or accountant can connect it.</p>
            ) : manage && (!c.connected || replacing) ? (
              <ConnectForm accounts={usable} current={c.financialAccountId ?? ""} onDone={() => { setReplacing(false); res.reload(); }} />
            ) : null}
          </section>
        )}
      </Loadable>
    </SettingsLayout>
  );
}

function ConnectForm({ accounts, current, onDone }: { accounts: Account[]; current: string; onDone: () => void }) {
  const { api } = useSession();
  const [f, setF] = useState({ clientId: "", clientSecret: "", webhookSecret: "", financialAccountId: current });
  const [errors, setErrors] = useState<Partial<Record<keyof typeof f, string>>>({});
  const save = useSubmit(onDone);
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, ...patch }));
  const field = (key: keyof typeof f) => errors[key] ?? (save.error.startsWith(`${key}: `) ? save.error.slice(key.length + 2) : undefined);
  const general = /^\w+: /.test(save.error) ? "" : save.error;

  function submit(e: FormEvent) {
    e.preventDefault();
    const missing = {
      clientId: f.clientId.trim().length < 8 ? "Enter the client ID" : undefined,
      clientSecret: f.clientSecret.trim().length < 8 ? "Enter the client secret" : undefined,
      webhookSecret: f.webhookSecret.trim().length < 8 ? "Enter the webhook signing key" : undefined,
      financialAccountId: f.financialAccountId ? undefined : "Choose the account payments go into",
    };
    setErrors(missing);
    if (Object.values(missing).some(Boolean)) return;
    void save.run(async () => {
      await api(PATH, { method: "PUT", body: JSON.stringify(f) });
      return "Mobile money connected";
    });
  }
  const secret = (key: "clientId" | "clientSecret" | "webhookSecret", label: string, hint: string, type = "password") => (
    <Field label={label} required error={field(key)} hint={hint}>
      <input className="input" type={type} autoComplete="off" spellCheck={false} value={f[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  return (
    <form className="pay-connect" onSubmit={submit} noValidate>
      {general && <p className="text-negative" role="alert">{general}</p>}
      <div className="form-grid">
        {secret("clientId", "Client ID", "From the application you made in your Paypack account", "text")}
        {secret("clientSecret", "Client secret", "Stored encrypted and never shown again")}
        {secret("webhookSecret", "Webhook signing key", "Proves a notification really came from Paypack")}
        <Field label="Money goes into" required error={field("financialAccountId")} hint={accounts.length ? "Usually your mobile money account" : "Add an RWF mobile money account under Banking first"}>
          <select className="input" value={f.financialAccountId} onChange={(e) => set({ financialAccountId: e.target.value })}>
            <option value="">Choose</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
      </div>
      <button type="submit" className="btn btn-primary" disabled={save.busy}>{save.busy ? "Checking the keys…" : "Connect"}</button>
    </form>
  );
}
