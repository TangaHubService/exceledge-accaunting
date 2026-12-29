import { useMemo, useState } from "react";
import { usePreferences } from "../../lib/preferences";
import { useResource } from "../../lib/session";
import { useFeedback } from "../feedback";
import { Select } from "../Select";
import type { PartyFields } from "./lines";
import { type GridColumn, TField } from "./TxnKit";

type Dimension = { id: string; kind: "COST_CENTRE" | "PROJECT"; code: string; name: string; isActive: boolean };
type Location = { id: string; name: string | null; code: string | null; externalErpBranchId: string; isActive: boolean };

export const locationName = (l: Location) => l.name || l.code || l.externalErpBranchId;

/** What a line sends about its class and project. */
export const tagsOf = (l: PartyFields) => ({ ...(l.costCentre ? { costCentre: l.costCentre } : {}), ...(l.project ? { project: l.project } : {}) });

/**
 * Class and project columns, and the Location field, for a transaction form. Classes and locations show once they are
 * turned on in Advanced settings; the project column shows once the company has a project.
 */
export function useTags() {
  const { confirm } = useFeedback();
  const prefs = usePreferences("adv-categories", { classes: false, locations: false, warnClass: false });
  const classesOn = prefs.values.classes === true;
  const locationsOn = prefs.values.locations === true;
  const dimensions = useResource<Dimension[]>("/api/v1/books/dimensions").data;
  const locations = useResource<Location[]>(locationsOn ? "/api/v1/setup/branches" : null).data;
  const [branchId, setBranchId] = useState("");
  const [touched, setTouched] = useState(false);

  const options = useMemo(() => {
    const of = (kind: Dimension["kind"]) => [{ value: "", label: "None" }, ...(dimensions ?? []).filter((d) => d.kind === kind && d.isActive).map((d) => ({ value: d.code, label: d.name, hint: d.code === d.name ? undefined : d.code }))];
    return { classes: of("COST_CENTRE"), projects: of("PROJECT") };
  }, [dimensions]);

  /** Columns to add to a line grid; `caps` for grids with capital headings. */
  function columns<R extends PartyFields>(caps = false): GridColumn<R>[] {
    const label = (text: string) => (caps ? text.toUpperCase() : text);
    return [
      ...(classesOn ? [{ key: "costCentre" as keyof R & string, label: label("Class"), kind: "select" as const, options: options.classes, width: "13%", minWidth: 150, placeholder: "" }] : []),
      ...(options.projects.length > 1 ? [{ key: "project" as keyof R & string, label: label("Project"), kind: "select" as const, options: options.projects, width: "13%", minWidth: 150, placeholder: "" }] : []),
    ];
  }

  const active = (locations ?? []).filter((l) => l.isActive || l.id === branchId);
  const locationSelect = locationsOn ? <Select value={branchId} onChange={(v) => (setBranchId(v), setTouched(true))} options={[{ value: "", label: "None" }, ...active.map((l) => ({ value: l.id, label: locationName(l) }))]} aria-label="Location" /> : null;
  const field = locationSelect ? (
    <TField label="Location" className="w-md" hint={locations && !locations.some((l) => l.isActive) ? "Add locations under Reports, Classes and locations" : undefined}>
      {locationSelect}
    </TField>
  ) : null;

  /** Asks before saving lines without a class, when Advanced settings say so. False means go back to the form. */
  async function confirmMissing(lines: PartyFields[]) {
    const missing = lines.filter((l) => !l.costCentre).length;
    if (!classesOn || prefs.values.warnClass !== true || !missing) return true;
    return confirm({ title: missing === 1 ? "One line has no class" : `${missing} lines have no class`, body: "They will show as Not specified in profit and loss by class.", confirmLabel: "Save anyway" });
  }

  return {
    columns,
    field,
    locationSelect,
    classesOn,
    classOptions: options.classes,
    projectOptions: options.projects,
    confirmMissing,
    /** Sent only when there is something to say, so a correction made with locations off keeps the location. */
    body: branchId ? { branchId } : touched ? { branchId: null } : {},
    /** Shows a saved document's location. */
    load: (id: string | null | undefined) => (setBranchId(id ?? ""), setTouched(false)),
  };
}
