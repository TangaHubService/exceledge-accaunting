import { prisma } from "./prisma";

/** A company-wide settings section saved from the Settings screens (`/workspace/records/settings/<section>`). */
export async function companySettings(companyId: string, section: string): Promise<Record<string, unknown>> {
  const row = await prisma.workspaceRecord.findFirst({ where: { companyId, collection: "settings", recordId: section, ownerErpUserId: 0 } });
  return ((row?.data as { values?: Record<string, unknown> } | null)?.values ?? {}) as Record<string, unknown>;
}

const on = (v: unknown) => v === true;
const text = (v: unknown, fallback: string) => (typeof v === "string" && v.trim() ? v.trim() : fallback);

/** Every Sales setting the server acts on, with the defaults the screen shows. */
export async function salesPrefs(companyId: string) {
  const [form, products, progress, feedback, delivery, digest] = await Promise.all(
    ["sales-form", "sales-products", "sales-progress", "sales-feedback", "sales-delivery", "sales-ai"].map((s) => companySettings(companyId, s)),
  );
  const method = text(form.delivery, "None");
  return {
    manualNumbers: on(form.manualNumbers),
    shipping: on(form.shipping),
    deposit: on(form.deposit),
    tags: on(form.invoiceTags),
    delivery: method === "Print later" ? "PRINT_LATER" : method === "Send later" ? "SEND_LATER" : null,
    priceRules: on(products.priceRules),
    revenueRecognition: on(products.revenueRecognition),
    progressInvoicing: on(progress.partial),
    showCompletedLines: on(progress.completed),
    survey: { work: on(feedback.work), review: on(feedback.review), referral: on(feedback.referral), everyDays: Number(text(feedback.frequency, "90 days").match(/\d+/)?.[0] ?? 90) },
    emailFormat: text(delivery.emailFormat, "PDF attachment") as "PDF attachment" | "Link and PDF" | "Link only",
    dailyDigest: on(digest.dailyDigest),
  };
}


const TERM_DAYS: Record<string, number> = { "Due on receipt": 0, "Net 15": 15, "Net 30": 30, "Net 60": 60 };

/** Every Expenses setting the server acts on. Keys whose default changed from the old screen are new (itemsTable, billTags). */
export async function expensePrefs(companyId: string) {
  const [bills, po, messages] = await Promise.all(["expenses-bills", "expenses-po", "expenses-messages"].map((s) => companySettings(companyId, s)));
  const terms = text(bills.terms, "");
  return {
    itemsTable: bills.itemsTable !== false,
    tags: on(bills.billTags),
    byCustomer: on(bills.byCustomer),
    // Charging a cost on needs to know whose cost it is.
    billable: on(bills.byCustomer) && on(bills.billable),
    termDays: terms in TERM_DAYS ? TERM_DAYS[terms] : null,
    purchaseOrders: po.use !== false,
    message: text(messages.email, ""),
  };
}

export const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Every Time setting the server acts on, with the defaults the screen shows. */
export async function timePrefs(companyId: string) {
  const [general, sheet] = await Promise.all(["time-general", "time-sheet"].map((s) => companySettings(companyId, s)));
  const firstDay = (WEEK_DAYS as readonly string[]).includes(String(general.firstDay)) ? (String(general.firstDay) as (typeof WEEK_DAYS)[number]) : "Sunday";
  return {
    firstDay,
    /** 0 = Sunday, as Date.getUTCDay() counts */
    firstDayIndex: WEEK_DAYS.indexOf(firstDay),
    serviceField: sheet.service !== false,
    billable: sheet.billable !== false,
  };
}

export const AUTO_INVOICE = ["Off", "Every Monday", "First day of the month"] as const;

/** Every Advanced setting the server acts on. A company that never opened the screen keeps the old behaviour. */
export async function advancedPrefs(companyId: string) {
  const [automation, other] = await Promise.all(["adv-automation", "adv-other"].map((s) => companySettings(companyId, s)));
  return {
    autoSupplierCredits: on(automation.autoPay),
    autoInvoice: ((AUTO_INVOICE as readonly unknown[]).includes(automation.unbilled) ? automation.unbilled : "Off") as (typeof AUTO_INVOICE)[number],
    prefillBills: on(automation.prefill),
    uniqueCheques: other.cheque !== false,
    warnJournalNumber: on(other.journal),
  };
}

/** Both send company data to an outside AI service, so each is off until the company turns it on. */
export async function aiPrefs(companyId: string) {
  const values = await companySettings(companyId, "ai");
  return { receiptReading: on(values.receiptReading), assistant: on(values.assistant) };
}
