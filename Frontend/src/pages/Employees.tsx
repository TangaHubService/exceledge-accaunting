import { Plus } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useFeedback } from "../components/feedback";
import { Footer, FormError, MoneyInput, parseAmount, useSubmit } from "../components/forms";
import { Drawer, ErrorState, Field, SkeletonRows } from "../components/ui";
import { useCompany } from "../lib/company";
import { amount, humanize } from "../lib/format";
import { AddEmployeeDrawer } from "../components/team/AddEmployeeDrawer";
import { EmployeesHero } from "../components/team/EmployeesHero";
import { navigate, setQueryParam, useLocation } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import {
  employeeFromServer,
  employeeToServer,
  type StoredEmployee,
} from "../lib/employees";

export function Employees() {
  const { query } = useLocation();
  const { api, can } = useSession();
  const { toast } = useFeedback();
  const list = useResource<Array<Record<string, unknown>>>(can("team:view") ? "/api/v1/team/employees" : null);
  const employees = useMemo(() => (list.data ?? []).map(employeeFromServer), [list.data]);
  const [creating, setCreating] = useState(query.get("new") === "1");

  useEffect(() => {
    setCreating(query.get("new") === "1");
  }, [query]);

  const { currency } = useCompany();
  const manage = can("team:manage");
  const [costing, setCosting] = useState<{ id: string; name: string } | null>(null);
  const costOf = (id: string) => {
    const cost = list.data?.find((e) => e.id === id)?.hourlyCost;
    return cost == null ? null : Number(cost);
  };
  const showHero = employees.length === 0;

  function openCreate() {
    setCreating(true);
    setQueryParam("new", "1");
  }

  function closeCreate() {
    setCreating(false);
    setQueryParam("new", null);
  }

  async function onSaved(employee: StoredEmployee) {
    await api(`/api/v1/team/employees/${encodeURIComponent(employee.id)}`, { method: "PUT", body: JSON.stringify(employeeToServer(employee)) });
    toast(`${employee.displayName} saved`);
    list.reload();
    closeCreate();
  }

  return (
    <div className="ee-team-page">
      <nav className="ee-cust-crumbs" aria-label="Breadcrumb">
        <span>Team</span>
        <span className="ee-cust-crumbs-sep">/</span>
        <span>Employees</span>
      </nav>

      <header className="ee-cust-page-head">
        <h1>Employees</h1>
        {!showHero && (
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} aria-hidden="true" />
            Add employee
          </button>
        )}
      </header>

      {list.error ? (
        <ErrorState message={list.error} onRetry={list.reload} />
      ) : list.loading && !list.data ? (
        <SkeletonRows />
      ) : showHero ? (
        <EmployeesHero onAdd={openCreate} onImport={() => navigate("/import-data/employees")} />
      ) : (
        <div className="ee-team-list panel">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Job title</th>
                <th>Department</th>
                <th>Status</th>
                {manage ? <th className="num">Cost per hour ({currency})</th> : null}
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id}>
                  <td>
                    <span className="strong">{e.displayName}</span>
                    {e.email ? <span className="sub">{e.email}</span> : null}
                  </td>
                  <td>{e.jobTitle || <span className="subtle">—</span>}</td>
                  <td>{e.department || <span className="subtle">—</span>}</td>
                  <td>{humanize(e.employmentStatus)}</td>
                  {manage ? (
                    <td className="num nowrap">
                      {costOf(e.id) == null ? <span className="subtle">Not set</span> : amount(costOf(e.id)!)}{" "}
                      <button type="button" className="btn btn-sm" aria-label={`Change cost per hour of ${e.displayName}`} onClick={() => setCosting({ id: e.id, name: e.displayName })}>
                        Change
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="table-caption">
            <button type="button" className="ee-link-btn" onClick={() => navigate("/time")}>
              Time
            </button>
            {" · "}
            <button type="button" className="ee-link-btn" onClick={() => navigate("/time/single")}>
              Single time activity
            </button>
            {" · "}
            <button type="button" className="ee-link-btn" onClick={() => navigate("/time/weekly")}>
              Weekly timesheet
            </button>
          </p>
        </div>
      )}

      {costing && (
        <CostForm
          employee={costing}
          current={costOf(costing.id)}
          onClose={() => setCosting(null)}
          onSaved={() => {
            setCosting(null);
            list.reload();
          }}
        />
      )}
      {creating && <AddEmployeeDrawer onClose={closeCreate} onSaved={onSaved} team={employees} />}
    </div>
  );
}

function CostForm({ employee, current, onClose, onSaved }: { employee: { id: string; name: string }; current: number | null; onClose: () => void; onSaved: () => void }) {
  const { api } = useSession();
  const [cost, setCost] = useState(current == null ? "" : String(current));
  const [fillPast, setFillPast] = useState(true);
  const { busy, error, run } = useSubmit(onSaved);
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const { filled } = await api<{ filled: number }>(`/api/v1/team/employees/${encodeURIComponent(employee.id)}/cost`, { method: "PUT", body: JSON.stringify({ hourlyCost: cost.trim() ? parseAmount(cost) : null, fillPast }) });
      return `Cost per hour saved${filled ? `, and used on ${filled} earlier time ${filled === 1 ? "entry" : "entries"}` : ""}`;
    });
  }
  return (
    <Drawer title={`Cost per hour: ${employee.name}`} onClose={onClose} footer={<Footer onCancel={onClose} busy={busy} label="Save" formId="employee-cost-form" />}>
      <FormError message={error} />
      <form id="employee-cost-form" onSubmit={submit} className="form-grid">
        <Field label="Cost per hour" className="span-2" hint="Pay and other costs for one hour. It shows as labour cost on projects and is never posted to your books.">
          <MoneyInput value={cost} onChange={setCost} />
        </Field>
        <label className="check span-2">
          <input type="checkbox" checked={fillPast} onChange={(e) => setFillPast(e.target.checked)} />
          Also use it for this person's earlier time that has no cost yet
        </label>
      </form>
    </Drawer>
  );
}
