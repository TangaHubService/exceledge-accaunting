import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useFeedback } from "../feedback";
import { Select } from "../Select";
import { useResource, useSession } from "../../lib/session";
import { useCustomers, useProductOptions } from "../../lib/txn";

type Rule = { id: string; name: string; customerId: string | null; customerName: string | null; itemId: string | null; itemName: string | null; percent: number };

/** Price rules saved on the server; sales forms price an item by the most specific one. */
export function PriceRules() {
  const { api, can } = useSession();
  const { toast } = useFeedback();
  const rules = useResource<Rule[]>("/api/v1/sales/price-rules");
  const { customers } = useCustomers();
  const { items } = useProductOptions();
  const [draft, setDraft] = useState({ name: "", customerId: "", itemId: "", percent: "" });
  const [busy, setBusy] = useState(false);
  const canEdit = can("setup:prepare");

  async function add() {
    const percent = Number(draft.percent);
    if (!draft.name.trim()) return toast("Give the rule a name", { error: true });
    if (!draft.customerId && !draft.itemId) return toast("Choose a customer, a product or both", { error: true });
    if (!draft.percent.trim() || !Number.isFinite(percent) || percent < -100) return toast("Enter a percentage, such as -10 for 10% off", { error: true });
    setBusy(true);
    try {
      await api("/api/v1/sales/price-rules", { method: "POST", body: JSON.stringify({ name: draft.name.trim(), customerId: draft.customerId || null, itemId: draft.itemId || null, percent }) });
      setDraft({ name: "", customerId: "", itemId: "", percent: "" });
      rules.reload();
      toast("Price rule added");
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }

  async function remove(rule: Rule) {
    setBusy(true);
    try {
      await api(`/api/v1/sales/price-rules/${rule.id}`, { method: "DELETE" });
      rules.reload();
      toast(`Price rule ${rule.name} deleted`);
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ee-settings-card">
      <header className="ee-settings-card-head">
        <h2>Price rules</h2>
        <p>Change an item's sales price for a customer, a product, or both. A rule for both wins over a product rule, which wins over a customer rule. Use a minus for a discount.</p>
      </header>
      {rules.error ? <p className="ee-settings-hint" role="alert">Couldn't load price rules: {rules.error}</p> : null}
      <div className="ee-settings-table-wrap">
        <table className="ee-settings-table">
          <thead>
            <tr>
              <th>Rule</th>
              <th>Customer</th>
              <th>Product or service</th>
              <th>Change</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {(rules.data ?? []).map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td>
                <td>{r.customerName ?? "Any customer"}</td>
                <td>{r.itemName ?? "Any product"}</td>
                <td>{r.percent > 0 ? `+${r.percent}%` : `${r.percent}%`}</td>
                <td>
                  {canEdit ? (
                    <button type="button" className="ee-link-btn" aria-label={`Delete price rule ${r.name}`} disabled={busy} onClick={() => void remove(r)}>
                      <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
            {rules.data && !rules.data.length ? (
              <tr>
                <td colSpan={5} className="muted small">No price rules yet.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {canEdit ? (
        <div className="ee-settings-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "end" }}>
          <input className="ee-input-text ee-settings-field" aria-label="Rule name" placeholder="Rule name" maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <div style={{ minWidth: 180 }}>
            <Select aria-label="Customer" placeholder="Any customer" value={draft.customerId} onChange={(v) => setDraft({ ...draft, customerId: v })} options={[{ value: "", label: "Any customer" }, ...customers.map((c) => ({ value: c.id, label: c.name }))]} />
          </div>
          <div style={{ minWidth: 180 }}>
            <Select aria-label="Product or service" placeholder="Any product" value={draft.itemId} onChange={(v) => setDraft({ ...draft, itemId: v })} options={[{ value: "", label: "Any product" }, ...items.map((i) => ({ value: i.id, label: i.name }))]} />
          </div>
          <input className="ee-input-text ee-settings-field" style={{ width: 110 }} aria-label="Percent change" placeholder="-10 %" inputMode="decimal" value={draft.percent} onChange={(e) => setDraft({ ...draft, percent: e.target.value.replace(/[^\d.-]/g, "") })} />
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void add()}>
            {busy ? "Saving…" : "Add rule"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
