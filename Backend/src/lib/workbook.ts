import ExcelJS from "exceljs";

const MAX_BYTES = 5_000_000;
const MAX_ROWS = 20_000;

/** What a cell shows: formula results rather than formulas, dates as yyyy-mm-dd, rich text as plain text. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue);
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("text" in value) return cellText(value.text as ExcelJS.CellValue);
    return "";
  }
  return String(value);
}

/** Rows of the first sheet that has any, as text. */
export async function workbookRows(file: Buffer, keepBlank = false): Promise<string[][]> {
  if (file.length > MAX_BYTES) throw new Error("The Excel file is larger than 5 MB; export a shorter period");
  if (file.subarray(0, 4).toString("hex") === "d0cf11e0") throw new Error("This is an old Excel file (.xls). Open it in Excel, save it as .xlsx or CSV, then upload it again");
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(file as unknown as ArrayBuffer);
  } catch {
    throw new Error("This file isn't a readable Excel workbook (.xlsx)");
  }
  const sheet = book.worksheets.find((s) => s.actualRowCount > 0);
  if (!sheet) throw new Error("The Excel file is empty");
  if (sheet.rowCount > MAX_ROWS) throw new Error(`The sheet has more than ${MAX_ROWS.toLocaleString("en-US")} rows; export a shorter period`);
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row, number) => {
    // Blank rows keep their place, so a row here has the number the person sees in Excel.
    while (keepBlank && rows.length < number - 1) rows.push([]);
    const cells = Array.isArray(row.values) ? row.values.slice(1) : [];
    rows.push(Array.from(cells, (c) => cellText(c as ExcelJS.CellValue).trim()));
  });
  return rows;
}

export async function workbookToCsv(file: Buffer) {
  const quote = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return (await workbookRows(file)).map((r) => r.map(quote).join(",")).join("\n");
}
