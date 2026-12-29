import { useMemo } from "react";
import { type CsvImportConfig, CsvImportPage } from "../components/CsvImport";
import { Loadable } from "../components/ui";
import { useResource } from "../lib/session";

type ImportInfo = {
  id: string; title: string; noun: string; plural: string; hint: string; listPath: string; grouped: boolean;
  columns: Array<{ key: string; label: string; required: boolean; kind: string; aliases: string[]; example: string }>;
};

const quote = (v: string) => (/[",]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** Any of the document and list imports; the server says which columns each one takes. */
export function ImportRecords({ type }: { type: string }) {
  const info = useResource<ImportInfo>(`/api/v1/imports/${encodeURIComponent(type)}`);
  return <Loadable resource={info}>{(d) => <Ready info={d} />}</Loadable>;
}

function Ready({ info }: { info: ImportInfo }) {
  const config = useMemo<CsvImportConfig>(
    () => ({
      fields: info.columns.map((c) => ({ key: c.key, label: c.required ? `${c.label} *` : c.label, aliases: c.aliases, date: c.kind === "date" })),
      required: info.columns.filter((c) => c.required).map((c) => c.key),
      noun: info.noun,
      nounPlural: info.plural,
      endpoint: `/api/v1/imports/${info.id}`,
      listPath: info.listPath,
      back: { to: "/import-data", label: "Import data" },
      hint: info.hint,
      serverReads: true,
      templateRow: info.columns.map((c) => quote(c.example)).join(","),
    }),
    [info],
  );
  return <CsvImportPage config={config} />;
}
