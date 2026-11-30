import { useMemo } from "react";
import { usePreferences } from "./preferences";
import { useResource, useSession } from "./session";
import { useSuppliers } from "./txn";

export const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** A time entry as the server returns it. */
export type TimeEntry = {
  id: string;
  employeeId: string | null;
  supplierId: string | null;
  personName: string;
  customerId: string | null;
  customerName: string | null;
  projectId: string | null;
  itemId: string | null;
  service: string | null;
  activityDate: string;
  durationMinutes: number;
  startTime: string | null;
  endTime: string | null;
  breakMinutes: number;
  billable: boolean;
  hourlyRate: string | number | null;
  notes: string | null;
  billedInvoiceId: string | null;
  invoiceNumber: string | null;
  amount: number;
  createdByErpUserId: number | null;
};

/** Time settings, as the server enforces them. */
export function useTimePrefs() {
  const general = usePreferences("time-general", { firstDay: "Sunday" });
  const sheet = usePreferences("time-sheet", { service: true, billable: true });
  const firstDay = (WEEK_DAYS as readonly string[]).includes(String(general.values.firstDay)) ? String(general.values.firstDay) : "Sunday";
  return {
    loaded: general.loaded && sheet.loaded,
    firstDay,
    firstDayIndex: WEEK_DAYS.indexOf(firstDay as (typeof WEEK_DAYS)[number]),
    serviceField: sheet.values.service !== false,
    billable: sheet.values.billable !== false,
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const atNoon = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00Z`);

export function addDays(day: string, n: number) {
  const d = atNoon(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** The first day of the work week on or before a day, as the server works it out. */
export function weekStartOf(day: string, firstDayIndex: number) {
  const d = atNoon(day);
  return addDays(day, -((d.getUTCDay() - firstDayIndex + 7) % 7));
}

/** The seven days of the week starting on `start`. */
export function weekDays(start: string) {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, i);
    const d = atNoon(date);
    return { key: date, date, label: `${WEEK_DAYS[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()}` };
  });
}

export function weekLabel(start: string) {
  const f = (day: string, year = false) => atNoon(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  return `${f(start)} – ${f(addDays(start, 6), true)}`;
}

/** "1:30" → 90; "1.5" → 90; "" or rubbish → 0. */
export function parseDuration(value: string) {
  const v = value.trim();
  const hm = /^(\d{1,2}):([0-5]\d)$/.exec(v);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const dec = /^\d{1,2}(\.\d{1,2})?$/.exec(v);
  return dec ? Math.round(Number(v) * 60) : 0;
}

export const formatMinutes = (total: number) => `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;

export const minutesBetween = (start: string, end: string, breakMinutes: number) => {
  const m = (t: string) => (/^\d{2}:\d{2}$/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN);
  const worked = m(end) - m(start) - breakMinutes;
  return Number.isFinite(worked) && worked > 0 ? worked : 0;
};

/** Who can do the work: employees, then contractors (suppliers), keyed "employee:<id>" / "supplier:<id>". */
export function usePeople() {
  const { can } = useSession();
  const staff = useResource<Array<{ id: string; firstName: string; lastName: string; preferredName?: string | null; employmentStatus?: string }>>(can("team:view") ? "/api/v1/team/employees" : null);
  const { suppliers } = useSuppliers();
  return useMemo(
    () => [
      ...(staff.data ?? []).filter((e) => e.employmentStatus !== "inactive").map((e) => ({ value: `employee:${e.id}`, label: `${e.preferredName || e.firstName} ${e.lastName}`, group: "Employees" })),
      ...suppliers.map((s) => ({ value: `supplier:${s.id}`, label: s.name, group: "Contractors" })),
    ],
    [staff.data, suppliers],
  );
}

export const personPayload = (person: string) => ({
  employeeId: person.startsWith("employee:") ? person.slice(9) : null,
  supplierId: person.startsWith("supplier:") ? person.slice(9) : null,
});

export const personKey = (t: Pick<TimeEntry, "employeeId" | "supplierId">) => (t.employeeId ? `employee:${t.employeeId}` : t.supplierId ? `supplier:${t.supplierId}` : "");

/** Active services from Products and services, with their price as the default rate. */
export function useServices() {
  const { can } = useSession();
  const list = useResource<Array<{ id: string; name: string; type: string; salesPrice: number | string | null }>>(can("inventory:view") ? "/api/v1/inventory/items/options" : null);
  return useMemo(() => (list.data ?? []).filter((i) => i.type === "SERVICE").map((i) => ({ id: i.id, name: i.name, price: i.salesPrice == null ? null : Number(i.salesPrice) })), [list.data]);
}

/** Customer-specific hourly rates, to show the rate a billable entry will charge before it is saved. */
export function useBillingRates() {
  const { can } = useSession();
  const list = useResource<Array<{ customerId: string; itemId: string; hourlyRate: number }>>(can("ar:view") ? "/api/v1/time-billing/rates" : null);
  return list.data ?? [];
}

/** The rate the server will use when none is typed: the customer's rate for the service, else the service's price. */
export function defaultRate(rates: ReturnType<typeof useBillingRates>, services: ReturnType<typeof useServices>, customerId: string, itemId: string) {
  if (!itemId) return null;
  return rates.find((r) => r.customerId === customerId && r.itemId === itemId)?.hourlyRate ?? services.find((s) => s.id === itemId)?.price ?? null;
}
