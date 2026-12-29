import { useCompany } from "../../lib/company";
import {
  type EmployeeDraft,
  PAY_FREQUENCY_OPTIONS,
  PAY_METHOD_OPTIONS,
} from "../../lib/employees";
import { Select } from "../Select";
import { Field } from "../ui";

export function EmployeePayrollStep({
  draft,
  set,
}: {
  draft: EmployeeDraft;
  set: <K extends keyof EmployeeDraft>(key: K, value: EmployeeDraft[K]) => void;
}) {
  const { currency } = useCompany();

  return (
    <div className="ee-team-step">
      <h3 className="ee-team-step-title">Payroll details</h3>
      <div className="ee-cust-grid ee-cust-grid-2">
        <Field label="Pay frequency">
          <Select
            value={draft.payFrequency}
            onChange={(v) => set("payFrequency", v)}
            searchable={false}
            options={PAY_FREQUENCY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            placeholder="Select frequency"
            aria-label="Pay frequency"
          />
        </Field>
        <Field label="Currency">
          <Select
            value={draft.currency}
            onChange={(v) => set("currency", v)}
            searchable={false}
            options={[...new Set([currency, draft.currency, "RWF", "USD", "EUR"])].map((c) => ({ value: c, label: c }))}
            aria-label="Currency"
          />
        </Field>
        <Field label="Basic salary (gross)" className="span-2" hint="Enter the gross salary before deductions.">
          <input className="input" value={draft.basicSalary} onChange={(e) => set("basicSalary", e.target.value)} placeholder="0.00" inputMode="decimal" />
        </Field>
        <Field label="Cost per hour" className="span-2" hint="What an hour of this person costs you. Used for labour cost on projects; it is never posted.">
          <input className="input" value={draft.hourlyCost} onChange={(e) => set("hourlyCost", e.target.value)} placeholder="0.00" inputMode="decimal" />
        </Field>
        <Field label="Effective from" className="span-2">
          <input className="input" type="date" value={draft.effectiveFrom} onChange={(e) => set("effectiveFrom", e.target.value)} />
        </Field>
      </div>

      <h3 className="ee-team-step-title ee-team-step-title-spaced">Payment details</h3>
      <div className="ee-cust-grid ee-cust-grid-2">
        <Field label="Payment method">
          <Select
            value={draft.paymentMethod}
            onChange={(v) => set("paymentMethod", v)}
            searchable={false}
            options={PAY_METHOD_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            placeholder="Select method"
            aria-label="Payment method"
          />
        </Field>
        <Field label="Bank or mobile money provider">
          <input className="input" maxLength={80} value={draft.bankName} onChange={(e) => set("bankName", e.target.value)} />
        </Field>
        <Field label="Account holder name">
          <input className="input" value={draft.accountHolder} onChange={(e) => set("accountHolder", e.target.value)} placeholder="Account holder name" />
        </Field>
        <Field label="Account number">
          <input className="input" value={draft.accountNumber} onChange={(e) => set("accountNumber", e.target.value)} placeholder="Account number" />
        </Field>
      </div>

      <h3 className="ee-team-step-title ee-team-step-title-spaced">Statutory details</h3>
      <div className="ee-cust-grid ee-cust-grid-2">
        <Field label="Tax identification number (TIN)">
          <input className="input" value={draft.tin} onChange={(e) => set("tin", e.target.value)} placeholder="TIN" />
        </Field>
        <Field label="RSSB number">
          <input className="input" value={draft.rssb} onChange={(e) => set("rssb", e.target.value)} placeholder="RSSB number" />
        </Field>
      </div>
    </div>
  );
}
