/** The employee form: its steps, choices and the shape the API uses. */

export const EMPLOYEE_STEPS = [
  { id: "personal", label: "Personal details", nextLabel: "Next: Employment" },
  { id: "employment", label: "Employment", nextLabel: "Next: Payroll" },
  { id: "payroll", label: "Payroll", nextLabel: "Save employee" },
] as const;

export type EmployeeStepId = (typeof EMPLOYEE_STEPS)[number]["id"];

export const GENDER_OPTIONS = [
  { value: "", label: "Select gender" },
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
  { value: "prefer_not", label: "Prefer not to say" },
] as const;

export const EMPLOYMENT_TYPE_OPTIONS = [
  { value: "", label: "Select type" },
  { value: "full_time", label: "Full time" },
  { value: "part_time", label: "Part time" },
  { value: "contract", label: "Contract" },
  { value: "intern", label: "Intern" },
] as const;

export const EMPLOYMENT_STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "onboarding", label: "Onboarding" },
  { value: "on_leave", label: "On leave" },
  { value: "terminated", label: "Terminated" },
] as const;

export const PROBATION_OPTIONS = [
  { value: "", label: "Select period" },
  { value: "none", label: "None" },
  { value: "1m", label: "1 month" },
  { value: "3m", label: "3 months" },
  { value: "6m", label: "6 months" },
] as const;

export const WORK_SCHEDULE_OPTIONS = [
  { value: "", label: "Select schedule" },
  { value: "standard", label: "Standard (Mon–Fri)" },
  { value: "shift", label: "Shift work" },
  { value: "flexible", label: "Flexible" },
] as const;

export const PAY_FREQUENCY_OPTIONS = [
  { value: "", label: "Select frequency" },
  { value: "monthly", label: "Monthly" },
  { value: "biweekly", label: "Bi-weekly" },
  { value: "weekly", label: "Weekly" },
] as const;

export const PAY_METHOD_OPTIONS = [
  { value: "", label: "Select method" },
  { value: "bank", label: "Bank transfer" },
  { value: "mobile", label: "Mobile money" },
  { value: "cash", label: "Cash" },
] as const;

export type EmployeeDraft = {
  firstName: string;
  lastName: string;
  middleName: string;
  preferredName: string;
  dateOfBirth: string;
  gender: string;
  nationalId: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  employeeId: string;
  jobTitle: string;
  department: string;
  employmentType: string;
  joiningDate: string;
  workLocation: string;
  reportingManager: string;
  employmentStatus: string;
  contractStart: string;
  contractEnd: string;
  probation: string;
  workSchedule: string;
  payFrequency: string;
  currency: string;
  basicSalary: string;
  hourlyCost: string;
  effectiveFrom: string;
  paymentMethod: string;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  tin: string;
  rssb: string;
};

export type StoredEmployee = EmployeeDraft & {
  id: string;
  displayName: string;
  createdAt: string;
};

const DRAFT_KEY = "ee-team-employee-draft";

export function emptyEmployeeDraft(currency = "RWF"): EmployeeDraft {
  return {
    firstName: "",
    lastName: "",
    middleName: "",
    preferredName: "",
    dateOfBirth: "",
    gender: "",
    nationalId: "",
    email: "",
    phone: "+250",
    address: "",
    city: "",
    country: "RW",
    employeeId: "Auto-generated",
    jobTitle: "",
    department: "",
    employmentType: "",
    joiningDate: "",
    workLocation: "",
    reportingManager: "",
    employmentStatus: "active",
    contractStart: "",
    contractEnd: "",
    probation: "",
    workSchedule: "",
    payFrequency: "",
    currency,
    basicSalary: "",
    hourlyCost: "",
    effectiveFrom: "",
    paymentMethod: "",
    bankName: "",
    accountHolder: "",
    accountNumber: "",
    tin: "",
    rssb: "",
  };
}

export function employeeDisplayName(d: EmployeeDraft) {
  return [d.firstName, d.lastName].filter(Boolean).join(" ").trim() || "Employee";
}

/** Earlier records keep the short codes the form used to save. */
const OLD_LABELS: Record<string, Record<string, string>> = {
  department: { finance: "Finance", operations: "Operations", sales: "Sales", hr: "Human resources", it: "IT", other: "Other" },
  bankName: { bk: "Bank of Kigali", equity: "Equity Bank", gtbank: "GTBank", other: "Other" },
};

/** An API employee row in the shape the screens use. Pay fields are absent for people who can't manage the team. */
export function employeeFromServer(row: Record<string, unknown>): StoredEmployee {
  const blank = emptyEmployeeDraft();
  const draft: Record<string, string> = { ...blank };
  for (const key of Object.keys(blank)) {
    const value = row[key];
    if (value === null || value === undefined) continue;
    draft[key] = /Date$|^contract(Start|End)$|^dateOfBirth$|^effectiveFrom$/.test(key) ? String(value).slice(0, 10) : (OLD_LABELS[key]?.[String(value)] ?? String(value));
  }
  draft.employeeId = String(row.employeeNumber ?? "");
  const employee = draft as unknown as EmployeeDraft;
  return { ...employee, id: String(row.id), displayName: employeeDisplayName(employee), createdAt: String(row.createdAt ?? "") };
}

/** What the API takes when saving an employee. */
export function employeeToServer(draft: EmployeeDraft) {
  const { employeeId: _generatedByServer, ...rest } = draft;
  return { ...rest, basicSalary: draft.basicSalary === "" ? null : Number(draft.basicSalary), hourlyCost: draft.hourlyCost === "" ? null : Number(draft.hourlyCost) };
}

export function loadEmployeeDraft(): EmployeeDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    return { ...emptyEmployeeDraft(), ...(JSON.parse(raw) as EmployeeDraft) };
  } catch {
    return null;
  }
}

export function saveEmployeeDraft(draft: EmployeeDraft) {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

export function clearEmployeeDraft() {
  sessionStorage.removeItem(DRAFT_KEY);
}
