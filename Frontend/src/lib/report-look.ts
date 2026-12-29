import { amount } from "./format";
import { type Prefs, usePreferences } from "./preferences";

export const REPORT_LOOK_DEFAULTS: Prefs = { header: true, footer: true, column: false, banded: false, empty: true, grid: true, number: "1,234.00", view: "Comfortable" };

/** How the company wants its reports to look (Settings, Reports). */
export const lookClass = (look: Prefs) => [look.banded && "look-banded", !look.grid && "look-no-grid", look.column && "look-figures", look.view === "Compact" && "look-compact"].filter(Boolean).join(" ");

/** A figure in the chosen number format; an empty one is a dash or a blank. */
export function lookFigure(look: Prefs, value: unknown) {
  if (value === null || value === undefined || value === "") return look.empty ? "—" : "";
  const n = Number(value);
  if (look.number === "Thousands") return amount(n / 1000);
  return amount(n, look.number === "1,234" ? 0 : 2);
}

export function useReportLook() {
  const prefs = usePreferences("reports", REPORT_LOOK_DEFAULTS);
  return { ...prefs, look: prefs.values };
}
