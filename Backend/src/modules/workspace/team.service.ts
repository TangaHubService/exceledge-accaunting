import { randomUUID } from "node:crypto";
import { type Employee, Prisma } from "@prisma/client";
import { z } from "zod";
import { nextNumber } from "../../lib/documents";
import { timePrefs } from "../../lib/company-settings";
import { type Actor, clientId, HttpError, isoDay, notFound, optionalDay, optionalText, toDate } from "../../lib/http";
import { inTransaction, prisma } from "../../lib/prisma";
import { openEmployee, sealEmployee } from "./employee-privacy";
import { writeAudit } from "../audit/audit.service";

const audit = (companyId: string, actor: Actor, action: string, entityType: string, entityId: string, afterJson?: unknown) =>
  writeAudit({ companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action, entityType, entityId, afterJson, ...actor.meta });

export const employeeBody = z.object({
  firstName: z.string().trim().min(1, "Enter a first name").max(100),
  lastName: z.string().trim().min(1, "Enter a last name").max(100),
  middleName: optionalText(100),
  preferredName: optionalText(100),
  email: z.union([z.string().trim().email("Enter a valid email"), z.literal("")]).nullish().transform((v) => v || null),
  phone: optionalText(30),
  address: optionalText(500),
  city: optionalText(100),
  country: optionalText(60),
  gender: optionalText(30),
  jobTitle: optionalText(150),
  department: optionalText(150),
  employmentType: optionalText(60),
  joiningDate: optionalDay,
  workLocation: optionalText(150),
  reportingManager: optionalText(150),
  employmentStatus: z.string().trim().max(40).default("active"),
  contractStart: optionalDay,
  contractEnd: optionalDay,
  probation: optionalText(60),
  workSchedule: optionalText(60),
  dateOfBirth: optionalDay,
  nationalId: optionalText(40),
  payFrequency: optionalText(40),
  currency: optionalText(3),
  basicSalary: z.number().min(0).nullish(),
  hourlyCost: z.number().min(0).nullish(),
  effectiveFrom: optionalDay,
  paymentMethod: optionalText(40),
  bankName: optionalText(100),
  accountHolder: optionalText(150),
  accountNumber: optionalText(60),
  tin: optionalText(40),
  rssb: optionalText(40),
});

const RESTRICTED = ["dateOfBirth", "nationalId", "payFrequency", "currency", "basicSalary", "hourlyCost", "effectiveFrom", "paymentMethod", "bankName", "accountHolder", "accountNumber", "tin", "rssb"] as const;

/** Pay, bank and identity details only reach people who can manage the team. */
export function presentEmployee(employee: Employee, canSeePrivate: boolean) {
  const { basicSalaryEnc: _sealed, ...row } = canSeePrivate ? openEmployee(employee) : employee;
  if (canSeePrivate) return row;
  const copy: Record<string, unknown> = { ...row };
  for (const key of RESTRICTED) delete copy[key];
  return copy;
}

export async function listEmployees(companyId: string, canSeePrivate: boolean) {
  const rows = await prisma.employee.findMany({ where: { companyId }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 2000 });
  return rows.map((r) => presentEmployee(r, canSeePrivate));
}

export async function getEmployee(companyId: string, id: string, canSeePrivate: boolean) {
  const row = await prisma.employee.findFirst({ where: { id, companyId } });
  if (!row) throw notFound("Employee");
  return presentEmployee(row, canSeePrivate);
}

export async function saveEmployee(companyId: string, id: string, input: z.infer<typeof employeeBody>, actor: Actor) {
  clientId.parse(id);
  return inTransaction(async () => {
    const existing = await prisma.employee.findUnique({ where: { id } });
    if (existing && existing.companyId !== companyId) throw notFound("Employee");
    const data = {
      ...input,
      joiningDate: toDate(input.joiningDate),
      contractStart: toDate(input.contractStart),
      contractEnd: toDate(input.contractEnd),
      dateOfBirth: toDate(input.dateOfBirth),
      effectiveFrom: toDate(input.effectiveFrom),
    };
    if (data.contractStart && data.contractEnd && data.contractEnd < data.contractStart) throw new Error("The contract can't end before it starts");
    const row = existing
      ? await prisma.employee.update({ where: { id }, data: sealEmployee(data) })
      : await prisma.employee.create({ data: { id, companyId, employeeNumber: await nextNumber(companyId, "EMPLOYEE", "EMP"), createdByErpUserId: actor.erpUserId, ...sealEmployee(data) } });
    // The trail records that someone changed a record, never the salary or bank details themselves.
    await audit(companyId, actor, existing ? "UPDATE" : "CREATE", "Employee", id, { employeeNumber: row.employeeNumber, name: `${row.firstName} ${row.lastName}`, status: row.employmentStatus });
    return presentEmployee(row, true);
  });
}

export const employeeCostBody = z.object({ hourlyCost: z.number().min(0).max(1e9).nullable(), fillPast: z.boolean().default(false) });

/** Sets what an hour of this person costs. Time already costed keeps its rate; time without one can take the new rate. */
export async function setEmployeeCost(companyId: string, id: string, input: z.infer<typeof employeeCostBody>, actor: Actor) {
  return inTransaction(async () => {
    const changed = await prisma.employee.updateMany({ where: { id, companyId }, data: { hourlyCost: input.hourlyCost } });
    if (!changed.count) throw notFound("Employee");
    const filled = input.fillPast && input.hourlyCost != null ? (await prisma.timeActivity.updateMany({ where: { companyId, employeeId: id, costRate: null }, data: { costRate: input.hourlyCost } })).count : 0;
    // The amount stays out of the trail, like pay.
    await audit(companyId, actor, "UPDATE", "Employee", id, { changed: "cost per hour", timeEntriesCosted: filled });
    return { id, filled };
  });
}

/** Employees with recorded time are kept for the trail; mark them inactive instead. */
export async function deleteEmployee(companyId: string, id: string, actor: Actor) {
  return inTransaction(async () => {
    const row = await prisma.employee.findFirst({ where: { id, companyId } });
    if (!row) throw notFound("Employee");
    if (await prisma.timeActivity.count({ where: { employeeId: id } })) throw new Error("This employee has recorded time; mark them inactive instead");
    await prisma.employee.delete({ where: { id } });
    await audit(companyId, actor, "DELETE", "Employee", id, { employeeNumber: row.employeeNumber });
    return { id };
  });
}

/* ── Time ─────────────────────────────────────────────────────────────────────── */

/** What a time entry shows: never the cost per hour, which follows from pay. */
const PUBLIC_TIME = Object.fromEntries(Object.values(Prisma.TimeActivityScalarFieldEnum).filter((f) => f !== "costRate").map((f) => [f, true])) as Record<Exclude<keyof typeof Prisma.TimeActivityScalarFieldEnum, "costRate">, true>;

const MINUTES_IN_DAY = 24 * 60;
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use hh:mm for start and end times");

const entryFields = {
  employeeId: z.string().min(1).nullish(),
  /** A contractor (supplier) instead of an employee */
  supplierId: z.string().min(1).nullish(),
  personName: optionalText(200),
  customerId: z.string().min(1).nullish(),
  projectId: z.string().min(1).nullish(),
  /** A service from products and services */
  itemId: z.string().min(1).nullish(),
  service: optionalText(200),
  billable: z.boolean().default(false),
  hourlyRate: z.number().min(0).nullish(),
  notes: optionalText(2000),
};

export const timeBody = z.object({
  ...entryFields,
  date: isoDay,
  durationMinutes: z.number().int().positive("Enter how long this took").max(MINUTES_IN_DAY, "One entry can't be more than 24 hours").optional(),
  startTime: clock.nullish(),
  endTime: clock.nullish(),
  breakMinutes: z.number().int().min(0).max(MINUTES_IN_DAY).nullish(),
});

export const weeklyBody = z.object({
  employeeId: z.string().min(1).nullish(),
  supplierId: z.string().min(1).nullish(),
  personName: optionalText(200),
  /** The first day of the week shown; it must fall on the first day of the work week in Time settings */
  weekStart: isoDay.optional(),
  rows: z
    .array(
      z.object({
        customerId: z.string().min(1).nullish(),
        projectId: z.string().min(1).nullish(),
        itemId: z.string().min(1).nullish(),
        service: optionalText(200),
        billable: z.boolean().default(false),
        hourlyRate: z.number().min(0).nullish(),
        notes: optionalText(2000),
        days: z.array(z.object({ date: isoDay, durationMinutes: z.number().int().min(0).max(MINUTES_IN_DAY) })).max(7),
      }),
    )
    .min(1)
    .max(100),
});

type EntryInput = { employeeId?: string | null; supplierId?: string | null; personName?: string | null; customerId?: string | null; projectId?: string | null; itemId?: string | null; service?: string | null; billable?: boolean; hourlyRate?: number | null };
type Prefs = Awaited<ReturnType<typeof timePrefs>>;

/**
 * Checks who did the work, for whom and on what, against Time settings, and settles the hourly rate a billable
 * entry charges: the rate typed, else the customer's rate for the service, else the service's price.
 */
async function resolveEntry(companyId: string, input: EntryInput, prefs: Prefs) {
  if (input.employeeId && input.supplierId) throw new Error("Time is done by an employee or a contractor, not both");
  const employee = input.employeeId ? await prisma.employee.findFirst({ where: { id: input.employeeId, companyId } }) : null;
  if (input.employeeId && !employee) throw new Error("Choose an existing employee");
  const contractor = input.supplierId ? await prisma.supplier.findFirst({ where: { id: input.supplierId, companyId } }) : null;
  if (input.supplierId && !contractor) throw new Error("Choose an existing contractor");
  const personName = employee ? `${employee.firstName} ${employee.lastName}` : contractor ? contractor.name : input.personName;
  if (!personName) throw new Error("Choose who did the work");

  const project = input.projectId ? await prisma.project.findFirst({ where: { id: input.projectId, companyId } }) : null;
  if (input.projectId && !project) throw new Error("Choose an existing project");
  if (project?.customerId && input.customerId && project.customerId !== input.customerId) throw new Error(`Project ${project.name} belongs to another customer`);
  const customerId = input.customerId || project?.customerId || null;
  const customer = customerId ? await prisma.customer.findFirst({ where: { id: customerId, companyId } }) : null;
  if (customerId && !customer) throw new Error("Choose an existing customer");

  if (input.itemId && !prefs.serviceField) throw new Error("Turn on the service field in Time settings to put a service on time");
  const item = input.itemId ? await prisma.inventoryItem.findFirst({ where: { id: input.itemId, companyId } }) : null;
  if (input.itemId && !item) throw new Error("Choose an existing service");
  if (item && item.type !== "SERVICE") throw new Error(`${item.name} is not a service`);
  if (item && !item.isActive) throw new Error(`${item.name} is inactive`);

  let hourlyRate: number | null = null;
  if (input.billable) {
    if (!prefs.billable) throw new Error("Turn on billable time in Time settings to mark time billable");
    if (!customer) throw new Error("Choose the customer billable time is for");
    hourlyRate = input.hourlyRate ?? (await defaultBillingRate(companyId, customer.id, item?.id ?? null));
    if (!hourlyRate || hourlyRate <= 0) throw new Error("Enter an hourly rate, or give the service a price or this customer a rate for it");
  }
  return {
    employeeId: employee?.id ?? null,
    supplierId: contractor?.id ?? null,
    personName,
    customerId: customer?.id ?? null,
    customerName: customer?.name ?? null,
    projectId: project?.id ?? null,
    itemId: item?.id ?? null,
    service: item?.name ?? (prefs.serviceField ? input.service ?? null : null),
    billable: Boolean(input.billable),
    hourlyRate,
    costRate: employee?.hourlyCost ?? null,
  };
}

/** The customer's own rate for the service, else the service's sales price; null when neither is set. */
export async function defaultBillingRate(companyId: string, customerId: string | null, itemId: string | null) {
  if (!itemId) return null;
  if (customerId) {
    const own = await prisma.customerBillingRate.findUnique({ where: { companyId_customerId_itemId: { companyId, customerId, itemId } } });
    if (own) return Number(own.hourlyRate);
  }
  const item = await prisma.inventoryItem.findFirst({ where: { id: itemId, companyId }, select: { salesPrice: true } });
  return item?.salesPrice == null ? null : Number(item.salesPrice);
}

/** Minutes from start to end less the break, checked against any duration typed as well. */
function settleDuration(input: { durationMinutes?: number; startTime?: string | null; endTime?: string | null; breakMinutes?: number | null }) {
  if (!input.startTime && !input.endTime) {
    if (!input.durationMinutes) throw new Error("Enter how long this took");
    return { durationMinutes: input.durationMinutes, startTime: null, endTime: null, breakMinutes: 0 };
  }
  if (!input.startTime || !input.endTime) throw new Error("Enter both a start and an end time");
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const worked = toMin(input.endTime) - toMin(input.startTime) - (input.breakMinutes ?? 0);
  if (toMin(input.endTime) <= toMin(input.startTime)) throw new Error("The end time must be after the start time");
  if (worked <= 0) throw new Error("The break is longer than the time worked");
  if (input.durationMinutes && input.durationMinutes !== worked) throw new Error("The duration doesn't match the start, end and break times");
  return { durationMinutes: worked, startTime: input.startTime, endTime: input.endTime, breakMinutes: input.breakMinutes ?? 0 };
}

export async function createTime(companyId: string, input: z.infer<typeof timeBody>, actor: Actor) {
  const prefs = await timePrefs(companyId);
  const entry = await resolveEntry(companyId, input, prefs);
  const when = settleDuration(input);
  const row = await prisma.timeActivity.create({
    data: { companyId, ...entry, ...when, activityDate: toDate(input.date)!, notes: input.notes, createdByErpUserId: actor.erpUserId },
    select: PUBLIC_TIME,
  });
  await audit(companyId, actor, "CREATE", "TimeActivity", row.id, { person: entry.personName, minutes: when.durationMinutes, billable: entry.billable, hourlyRate: entry.hourlyRate });
  return row;
}

/** The first day of the work week on or before a date, as yyyy-mm-dd. */
export function weekStartOf(day: string, firstDayIndex: number) {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - firstDayIndex + 7) % 7));
  return d.toISOString().slice(0, 10);
}

/** Saves a weekly timesheet as one entry per day with time, all or nothing. Every day must fall in one work week. */
export async function createWeekly(companyId: string, input: z.infer<typeof weeklyBody>, actor: Actor) {
  const prefs = await timePrefs(companyId);
  const dates = input.rows.flatMap((r) => r.days.filter((d) => d.durationMinutes).map((d) => d.date.slice(0, 10))).sort();
  const weekStart = input.weekStart?.slice(0, 10) ?? (dates.length ? weekStartOf(dates[0], prefs.firstDayIndex) : undefined);
  if (weekStart) {
    if (new Date(`${weekStart}T12:00:00Z`).getUTCDay() !== prefs.firstDayIndex) throw new Error(`Weeks start on ${prefs.firstDay} in Time settings`);
    const last = new Date(`${weekStart}T12:00:00Z`);
    last.setUTCDate(last.getUTCDate() + 6);
    const end = last.toISOString().slice(0, 10);
    const outside = dates.find((d) => d < weekStart || d > end);
    if (outside) throw new Error(`${outside} is outside the week of ${weekStart}`);
  }
  return inTransaction(async () => {
    const batchId = randomUUID();
    const rows: Prisma.TimeActivityCreateManyInput[] = [];
    const perDay = new Map<string, number>();
    for (const row of input.rows) {
      if (!row.days.some((d) => d.durationMinutes)) continue;
      const entry = await resolveEntry(companyId, { ...row, employeeId: input.employeeId, supplierId: input.supplierId, personName: input.personName }, prefs);
      for (const day of row.days) {
        if (!day.durationMinutes) continue;
        const total = (perDay.get(day.date) ?? 0) + day.durationMinutes;
        if (total > MINUTES_IN_DAY) throw new Error(`${day.date} adds up to more than 24 hours`);
        perDay.set(day.date, total);
        rows.push({ companyId, ...entry, activityDate: toDate(day.date)!, durationMinutes: day.durationMinutes, notes: row.notes, batchId, createdByErpUserId: actor.erpUserId });
      }
    }
    if (!rows.length) throw new Error("Enter some time on at least one day");
    await prisma.timeActivity.createMany({ data: rows });
    await audit(companyId, actor, "CREATE", "TimeActivity", batchId, { entries: rows.length, minutes: rows.reduce((s, r) => s + r.durationMinutes, 0), weekStart });
    return { batchId, entries: rows.length, weekStart };
  });
}

export const timeAmount = (t: { billable: boolean; hourlyRate: Prisma.Decimal | number | null; durationMinutes: number }) =>
  t.billable && t.hourlyRate != null ? Math.round((Number(t.hourlyRate) * t.durationMinutes) / 0.6) / 100 : 0;

export async function listTime(
  companyId: string,
  filter: { employeeId?: string; supplierId?: string; customerId?: string; projectId?: string; from?: string; to?: string; status?: "unbilled" | "billed" | "nonbillable" },
) {
  const activityDate = { ...(filter.from ? { gte: new Date(`${filter.from}T00:00:00Z`) } : {}), ...(filter.to ? { lte: new Date(`${filter.to}T23:59:59Z`) } : {}) };
  const rows = await prisma.timeActivity.findMany({
    where: {
      companyId,
      ...(filter.employeeId ? { employeeId: filter.employeeId } : {}),
      ...(filter.supplierId ? { supplierId: filter.supplierId } : {}),
      ...(filter.customerId ? { customerId: filter.customerId } : {}),
      ...(filter.projectId ? { projectId: filter.projectId } : {}),
      ...(filter.from || filter.to ? { activityDate } : {}),
      ...(filter.status === "unbilled" ? { billable: true, billedInvoiceId: null } : filter.status === "billed" ? { billedInvoiceId: { not: null } } : filter.status === "nonbillable" ? { billable: false } : {}),
    },
    orderBy: [{ activityDate: "desc" }, { createdAt: "desc" }],
    take: 2000,
  });
  const invoiceIds = [...new Set(rows.map((r) => r.billedInvoiceId).filter(Boolean) as string[])];
  const invoices = new Map(
    (invoiceIds.length ? await prisma.arInvoice.findMany({ where: { companyId, id: { in: invoiceIds } }, select: { id: true, invoiceNumber: true } }) : []).map((i) => [i.id, i.invoiceNumber]),
  );
  return rows.map(({ costRate: _cost, ...r }) => ({ ...r, amount: timeAmount(r), invoiceNumber: r.billedInvoiceId ? invoices.get(r.billedInvoiceId) ?? null : null }));
}

export async function getTime(companyId: string, id: string) {
  const row = await prisma.timeActivity.findFirst({ where: { id, companyId }, select: PUBLIC_TIME });
  if (!row) throw notFound("Time activity");
  const invoice = row.billedInvoiceId ? await prisma.arInvoice.findFirst({ where: { id: row.billedInvoiceId, companyId }, select: { invoiceNumber: true } }) : null;
  return { ...row, amount: timeAmount(row), invoiceNumber: invoice?.invoiceNumber ?? null };
}

async function editableTime(companyId: string, id: string, actor: Actor) {
  const row = await prisma.timeActivity.findFirst({ where: { id, companyId } });
  if (!row) throw notFound("Time activity");
  if (row.billedInvoiceId) {
    const invoice = await prisma.arInvoice.findFirst({ where: { id: row.billedInvoiceId, companyId }, select: { invoiceNumber: true } });
    throw new Error(`This time is billed on invoice ${invoice?.invoiceNumber ?? ""}; remove it from that invoice or void the invoice first`.replace("  ", " "));
  }
  if (!actor.capabilities?.includes("team:manage") && row.createdByErpUserId !== actor.erpUserId) throw new HttpError(403, "Only the person who entered this time or a team manager can change it");
  return row;
}

export async function updateTime(companyId: string, id: string, input: z.infer<typeof timeBody>, actor: Actor) {
  return inTransaction(async () => {
    await prisma.$queryRaw`SELECT id FROM "time_activities" WHERE id = ${id} AND "companyId" = ${companyId} FOR UPDATE`;
    const before = await editableTime(companyId, id, actor);
    const prefs = await timePrefs(companyId);
    const entry = await resolveEntry(companyId, input, prefs);
    const when = settleDuration(input);
    // The cost of an hour stays what it was when the time was entered, unless someone else did the work.
    if (entry.employeeId === before.employeeId && before.costRate != null) entry.costRate = before.costRate;
    const row = await prisma.timeActivity.update({ where: { id }, select: PUBLIC_TIME, data: { ...entry, ...when, activityDate: toDate(input.date)!, notes: input.notes } });
    await writeAudit({
      companyId, erpUserId: actor.erpUserId ?? 0, erpRole: actor.erpRole, action: "UPDATE", entityType: "TimeActivity", entityId: id,
      beforeJson: { minutes: before.durationMinutes, billable: before.billable, hourlyRate: before.hourlyRate == null ? null : Number(before.hourlyRate), customerId: before.customerId },
      afterJson: { minutes: row.durationMinutes, billable: row.billable, hourlyRate: entry.hourlyRate, customerId: row.customerId },
      ...actor.meta,
    });
    return row;
  });
}

export async function deleteTime(companyId: string, id: string, actor: Actor) {
  return inTransaction(async () => {
    await prisma.$queryRaw`SELECT id FROM "time_activities" WHERE id = ${id} AND "companyId" = ${companyId} FOR UPDATE`;
    const row = await editableTime(companyId, id, actor);
    await prisma.timeActivity.delete({ where: { id } });
    await audit(companyId, actor, "DELETE", "TimeActivity", id, { person: row.personName, minutes: row.durationMinutes });
    return { id };
  });
}
