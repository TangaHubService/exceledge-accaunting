/** Reading an uploaded table: CSV in the browser, Excel through the server. */
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

/** RFC 4180-ish CSV: quoted fields, doubled quotes, CRLF or LF. Blank rows stay, so row numbers match the file. Semicolons too, which Excel writes in French. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\ufeff/, "");
  const head = src.split(/\r?\n/).slice(0, 10).join("\n").replace(/"[^"]*"/g, "");
  const separator = head.includes(";") && !head.includes(",") ? ";" : ",";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === separator) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export async function readTable(file: File, api: Api): Promise<string[][]> {
  if (file.size > 5 * 1024 * 1024) throw new Error("The file is larger than 5 MB. Split it into smaller files.");
  if (/\.xlsx$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return (await api<{ rows: string[][] }>("/api/v1/imports/read", { method: "POST", body: JSON.stringify({ data: btoa(binary) }) })).rows;
  }
  if (/\.csv$/i.test(file.name)) return parseCsv(await file.text());
  throw new Error("Choose an Excel (.xlsx) or CSV file. Save an old .xls file as .xlsx first.");
}

export const isBlank = (r: string[]) => !r.some((c) => c.trim());

/** Old systems print a title above the column names. The names are on the row that matches the most. */
export function headerRow(table: string[][], known: (cell: string) => boolean) {
  let best = 0;
  let most = 0;
  table.slice(0, 15).forEach((r, i) => {
    const hits = r.filter((c) => c.trim() && known(c)).length;
    if (hits > most) [best, most] = [i, hits];
  });
  return best;
}

export type DateOrder = "DMY" | "MDY" | "YMD";
/** A date in the order the file uses, as yyyy-mm-dd. Anything else goes on as it is, for the server to refuse. */
export function toIsoDate(value: string, order: DateOrder) {
  const m = value.trim().match(/^(\d{1,4})[/.\- ](\d{1,2})[/.\- ](\d{1,4})$/);
  if (!m || (m[1].length === 4 && order !== "YMD")) return value.trim().replace(/^(\d{4}-\d{2}-\d{2})[T ].*$/, "$1");
  const [y, mo, d] = order === "YMD" ? [m[1], m[2], m[3]] : order === "DMY" ? [m[3], m[2], m[1]] : [m[3], m[1], m[2]];
  return `${y.length === 2 ? `20${y}` : y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
}
