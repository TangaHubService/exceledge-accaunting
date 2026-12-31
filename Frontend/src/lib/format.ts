const TIME_ZONE = "Africa/Kigali";

const moneyFormatters = new Map<number, Intl.NumberFormat>();

function moneyFormatter(decimals: number) {
  let f = moneyFormatters.get(decimals);
  if (!f) {
    f = new Intl.NumberFormat("en-RW", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    moneyFormatters.set(decimals, f);
  }
  return f;
}

/** Prisma decimals arrive as strings; everything else as numbers. */
export function toNumber(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

let wholeFrancs = true;
/** RWF has no minor unit in practice. Set from the company's currency. */
export function setCompanyCurrency(currency: string) {
  wholeFrancs = currency === "RWF";
}

/** Amount without currency, for table cells where the currency is in the header. */
export function amount(value: number | string | null | undefined, decimals = 0): string {
  const n = toNumber(value);
  // Franc companies don't write ".00"; a real fraction is still shown.
  const places = decimals === 2 && wholeFrancs && Number.isInteger(Math.round(n * 100) / 100) ? 0 : decimals;
  const text = moneyFormatter(places).format(Math.abs(n));
  return n < 0 ? `−${text}` : text;
}

export function money(value: number | string | null | undefined, currency = "RWF", decimals = 0): string {
  return `${currency} ${amount(value, decimals)}`;
}

/** Debit-positive balance shown the way accountants read it: "1,200 Dr" / "450 Cr". */
export function drCr(value: number | string | null | undefined): string {
  const n = toNumber(value);
  if (Math.abs(n) < 0.005) return "0";
  return `${moneyFormatter(0).format(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: TIME_ZONE });
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE });

/** How dates are written, chosen by the company in Advanced settings. */
export const DATE_STYLES = ["29 Dec 2026", "29/12/2026", "12/29/2026", "2026-12-29"] as const;
type DateStyle = (typeof DATE_STYLES)[number];
let dateStyle: DateStyle = DATE_STYLES[0];
export function setDateStyle(style: string): DateStyle {
  dateStyle = (DATE_STYLES as readonly string[]).includes(style) ? (style as DateStyle) : DATE_STYLES[0];
  return dateStyle;
}
const isoIn = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
const localIso = isoIn(TIME_ZONE);
const utcIso = isoIn("UTC");
function styled(d: Date, words: Intl.DateTimeFormat, iso: Intl.DateTimeFormat) {
  // en-GB writes September as "Sept"; every month is shown with three letters.
  if (dateStyle === "29 Dec 2026") return words.formatToParts(d).map((p) => (p.type === "month" ? p.value.slice(0, 3) : p.value)).join("");
  const [y, m, day] = iso.format(d).split("-");
  return dateStyle === "29/12/2026" ? `${day}/${m}/${y}` : dateStyle === "12/29/2026" ? `${m}/${day}/${y}` : `${y}-${m}-${day}`;
}

export function date(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? "—" : styled(d, dateFormat, localIso);
}

const calendarFormat = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/** Financial year and period bounds are UTC calendar days (ends at 23:59:59.999Z), not instants. */
export function calendarDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? "—" : styled(d, calendarFormat, utcIso);
}

export function dateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(d.getTime()) ? "—" : `${styled(d, dateFormat, localIso)}, ${timeFormat.format(d)}`;
}

/** yyyy-mm-dd in Kigali time, for date inputs and API payloads. */
export function isoDay(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(d);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string | Date, to: string | Date = new Date()): number {
  const a = new Date(isoDay(new Date(from))).getTime();
  const b = new Date(isoDay(new Date(to))).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** "WALK_IN" → "Walk in" */
export function humanize(value: string | null | undefined): string {
  if (!value) return "";
  const s = value.replaceAll("_", " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const MODULE_LABELS: Record<string, string> = { AR: "Receivables", AP: "Payables", GL: "General ledger", POS: "Point of sale", TAX: "Tax", BANK: "Banking" };

/** Source module codes on journals ("AR", "SALES") as words. */
export function moduleLabel(code: string | null | undefined): string {
  if (!code) return "";
  return MODULE_LABELS[code.toUpperCase()] ?? humanize(code);
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
