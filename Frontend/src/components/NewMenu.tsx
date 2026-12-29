import { ChevronDown, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useT } from "../lib/i18n";
import { type MenuOptions, NEW_MAIN, NEW_MORE, type NewItem, newItemOffered } from "../lib/menu";
import { navigate, setQueryParam } from "../lib/router";
import { useSession } from "../lib/session";

/** Create: beside the sidebar it shows everything at once; in the top bar of a phone, the five everyday ones and the rest under More. */
export function NewMenu({ options, side, slim }: { options: MenuOptions; side?: boolean; slim?: boolean }) {
  const t = useT();
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const allowed = (i: NewItem) => newItemOffered(i, can, options);
  const main = NEW_MAIN.filter(allowed);
  const groups = NEW_MORE.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter((g) => g.items.length);

  useEffect(() => {
    if (!open) return setMore(false);
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    box.current?.querySelector<HTMLElement>(".new-panel button")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!main.length && !groups.length) return null;
  const all = side || more;
  const item = (i: NewItem) => (
    <button
      key={i.to}
      type="button"
      onClick={() => {
        setOpen(false);
        if (i.to === "?task=new") setQueryParam("task", "new");
        else navigate(i.to);
      }}
    >
      {t(i.label)}
    </button>
  );
  return (
    <div className="new-menu" ref={box}>
      <button ref={trigger} type="button" className="btn btn-primary new-btn" aria-expanded={open} aria-label={t("Create")} title={slim ? t("Create") : undefined} onClick={() => setOpen((o) => !o)}>
        <Plus size={17} aria-hidden="true" />
        {!slim && <span>{t("Create")}</span>}
      </button>
      {open && (
        <div className={`new-panel ${all ? "wide" : ""}`} role="group" aria-label={t("Create")}>
          <div className="new-main">
            {side && <strong>{t("Everyday")}</strong>}
            {main.map(item)}
          </div>
          {!side && groups.length > 0 && (
            <button type="button" className="new-more" aria-expanded={more} onClick={() => setMore((m) => !m)}>
              {t(more ? "Less" : "More")}
              <ChevronDown size={15} aria-hidden="true" className={more ? "open" : ""} />
            </button>
          )}
          {all && (
            <div className="new-groups">
              {groups.map((g) => (
                <div key={g.title}>
                  <strong>{t(g.title)}</strong>
                  {g.items.map(item)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
