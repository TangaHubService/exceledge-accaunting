import { ArrowDown, ArrowUp } from "lucide-react";
import { useState } from "react";
import { useT } from "../lib/i18n";
import type { MenuGroup } from "../lib/menu";
import { arranged, type MyMenu } from "../lib/my-menu";
import { Modal } from "./txn/TxnKit";

/** Choose which groups are pinned in the sidebar, and their order. */
export function CustomiseMenu({ menu, mine, onSave, onClose }: { menu: MenuGroup[]; mine: MyMenu; onSave: (next: MyMenu) => Promise<void>; onClose: () => void }) {
  const t = useT();
  const [groups, setGroups] = useState(() => arranged(menu, mine.order));
  const [off, setOff] = useState(mine.unpinned);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const move = (i: number, by: number) =>
    setGroups((g) => {
      const next = [...g];
      [next[i], next[i + by]] = [next[i + by]!, next[i]!];
      return next;
    });
  async function save() {
    setBusy(true);
    setError("");
    try {
      await onSave({ ...mine, order: groups.map((g) => g.id), unpinned: off });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t("Customise the menu")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn customise-reset" onClick={() => (setGroups(arranged(menu, [])), setOff([]))}>{t("Reset")}</button>
          <button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{t("Save")}</button>
        </>
      }
    >
      <p className="customise-note">{t("Pinned groups stay in the sidebar. The others are always under All apps. Only you see these choices.")}</p>
      <ul className="customise-list">
        {groups.map((g, i) => (
          <li key={g.id}>
            <label>
              <input type="checkbox" checked={!off.includes(g.id)} onChange={() => setOff((o) => (o.includes(g.id) ? o.filter((x) => x !== g.id) : [...o, g.id]))} />
              <span className="app-tile" style={{ background: g.color }}><g.icon size={15} aria-hidden="true" /></span>
              {t(g.label)}
            </label>
            <button type="button" className="ee-icon-btn" disabled={i === 0} aria-label={t("Move {name} up", { name: t(g.label) })} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
            <button type="button" className="ee-icon-btn" disabled={i === groups.length - 1} aria-label={t("Move {name} down", { name: t(g.label) })} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
          </li>
        ))}
      </ul>
      {error && <p className="customise-error" role="alert">{error}</p>}
    </Modal>
  );
}
