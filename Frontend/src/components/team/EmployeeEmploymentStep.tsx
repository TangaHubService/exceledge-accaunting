import {
  type EmployeeDraft,
  EMPLOYMENT_STATUS_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  PROBATION_OPTIONS,
  type StoredEmployee,
  WORK_SCHEDULE_OPTIONS,
} from "../../lib/employees";
import { useResource } from "../../lib/session";
import { Select } from "../Select";
import { Field } from "../ui";

type FormErrors = {
  joiningDate?: string;
};

export function EmployeeEmploymentStep({
  draft,
  set,
  errors = {},
  onBlurField,
  team,
}: {
  draft: EmployeeDraft;
  set: <K extends keyof EmployeeDraft>(key: K, value: EmployeeDraft[K]) => void;
  errors?: FormErrors;
  onBlurField?: (key: keyof FormErrors) => void;
  /** People already saved, to choose a manager and reuse their departments. */
  team: StoredEmployee[];
}) {
  const branches = useResource<Array<{ id: string; name: string }>>("/api/v1/setup/branches");
  const departments = [...new Set(team.map((e) => e.department).filter(Boolean))].sort();
  return (
    <div className="ee-team-step">
      <h3 className="ee-team-step-title">Employment details</h3>
      <div className="ee-cust-grid ee-cust-grid-2">
        <Field label="Employee ID">
          <input className="input" value="Given when saved" readOnly />
        </Field>
        <Field label="Job title">
          <input className="input" value={draft.jobTitle} onChange={(e) => set("jobTitle", e.target.value)} placeholder="Enter job title" />
        </Field>
        <Field label="Department">
          <input className="input" list="employee-departments" maxLength={80} value={draft.department} onChange={(e) => set("department", e.target.value)} />
          <datalist id="employee-departments">
            {departments.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </Field>
        <Field label="Employment type">
          <Select
            value={draft.employmentType}
            onChange={(v) => set("employmentType", v)}
            searchable={false}
            options={EMPLOYMENT_TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            placeholder="Select type"
            aria-label="Employment type"
          />
        </Field>
        <Field
          label="Joining date"
          required
          className="span-2"
          error={errors.joiningDate}
          hint={!errors.joiningDate ? "The date the employee starts working with your organisation." : undefined}
        >
          <input
            className="input"
            type="date"
            value={draft.joiningDate}
            onChange={(e) => set("joiningDate", e.target.value)}
            onBlur={() => onBlurField?.("joiningDate")}
          />
        </Field>
        <Field label="Work location">
          <Select
            value={draft.workLocation}
            onChange={(v) => set("workLocation", v)}
            options={[...(branches.data ?? []).map((b) => ({ value: b.name, label: b.name })), { value: "Remote", label: "Remote" }]}
            placeholder="Select location"
            aria-label="Work location"
          />
        </Field>
        <Field label="Reporting manager">
          <Select
            value={draft.reportingManager}
            onChange={(v) => set("reportingManager", v)}
            searchable
            options={team.map((e) => ({ value: e.displayName, label: e.displayName, hint: e.jobTitle || undefined }))}
            placeholder="Select manager"
            emptyText="No employees yet"
            aria-label="Reporting manager"
          />
        </Field>
        <Field label="Employment status" className="span-2">
          <Select
            value={draft.employmentStatus}
            onChange={(v) => set("employmentStatus", v)}
            searchable={false}
            options={EMPLOYMENT_STATUS_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            aria-label="Employment status"
          />
        </Field>
      </div>

      <h3 className="ee-team-step-title ee-team-step-title-spaced">Contract details</h3>
      <div className="ee-cust-grid ee-cust-grid-2">
        <Field label="Contract start date">
          <input className="input" type="date" value={draft.contractStart} onChange={(e) => set("contractStart", e.target.value)} />
        </Field>
        <Field label="Contract end date (optional)">
          <input className="input" type="date" value={draft.contractEnd} onChange={(e) => set("contractEnd", e.target.value)} />
        </Field>
        <Field label="Probation period">
          <Select
            value={draft.probation}
            onChange={(v) => set("probation", v)}
            searchable={false}
            options={PROBATION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            placeholder="Select period"
            aria-label="Probation period"
          />
        </Field>
        <Field label="Work schedule">
          <Select
            value={draft.workSchedule}
            onChange={(v) => set("workSchedule", v)}
            searchable={false}
            options={WORK_SCHEDULE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            placeholder="Select schedule"
            aria-label="Work schedule"
          />
        </Field>
      </div>
    </div>
  );
}
