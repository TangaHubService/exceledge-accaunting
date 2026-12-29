import { Bookmark, ChevronRight, LayoutGrid, ListChecks, type LucideIcon, PanelLeftClose, PanelLeftOpen, Plus, SlidersHorizontal, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../lib/i18n";
import { type MenuEntry, type MenuGroup, type MenuOptions, placeOf, visibleMenu } from "../lib/menu";
import { arranged, useMyMenu } from "../lib/my-menu";
import { Link, useLocation } from "../lib/router";
import { useSession } from "../lib/session";
import { CustomiseMenu } from "./CustomiseMenu";
import { NewMenu } from "./NewMenu";

export type MenuCounts = { approvals: number; receipts: number; toMatch: number };

const SLIM_KEY = "ee.menu.slim";

function saved<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* remembered until the page is closed */
  }
}

export function useSlimMenu() {
  const [slim, setSlim] = useState(() => saved(SLIM_KEY, false));
  return [slim, () => setSlim((s) => (remember(SLIM_KEY, !s), !s))] as const;
}

export function Sidebar({ slim, onSlim, phoneOpen, onClose, counts, options, pageName }: { slim: boolean; onSlim: () => void; phoneOpen: boolean; onClose: () => void; counts?: MenuCounts; options: MenuOptions; pageName: () => string }) {
  const t = useT();
  const { path } = useLocation();
  const { can } = useSession();
  const menu = useMemo(() => visibleMenu(can, options), [can, options]);
  const here = placeOf(path);
  const [open, setOpen] = useState<string[]>([]);
  // "bookmarks", "apps" or the id of a group.
  const [flyout, setFlyout] = useState<{ id: string; top: number } | null>(null);
  const [customising, setCustomising] = useState(false);
  const { mine, save, loaded, error: loadError } = useMyMenu();
  const [bookmarkError, setBookmarkError] = useState("");
  const opening = useRef<number | undefined>(undefined);
  const closing = useRef<number | undefined>(undefined);
  const phoneClose = useRef<HTMLButtonElement>(null);
  // On a phone the menu is always the full one.
  const icons = slim && !phoneOpen;

  // Arriving in another group opens that one only, so the menu stays short; the rest are one hover away.
  const group = here?.group.id;
  useEffect(() => {
    if (group) setOpen([group]);
  }, [group]);
  useEffect(() => setFlyout(null), [path]);
  useEffect(() => {
    if (!phoneOpen) return;
    phoneClose.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [phoneOpen, onClose]);
  useEffect(() => () => (window.clearTimeout(closing.current), window.clearTimeout(opening.current)), []);
  const flying = flyout !== null;
  useEffect(() => {
    if (!flying) return;
    const onDown = (e: MouseEvent) => !(e.target as Element).closest?.(".nav") && setFlyout(null);
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setFlyout(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => (document.removeEventListener("mousedown", onDown), document.removeEventListener("keydown", onKey));
  }, [flying]);

  const count = (e: MenuEntry) => (e.count && counts ? counts[e.count] : 0);
  const groupCount = (g: MenuGroup) => g.entries.reduce((s, e) => s + count(e), 0);

  function showFlyout(id: string, el: HTMLElement) {
    window.clearTimeout(closing.current);
    window.clearTimeout(opening.current);
    const rows = id === "bookmarks" ? mine.bookmarks.length + 1 : (menu.find((g) => g.id === id)?.entries.length ?? 0);
    setFlyout({ id, top: id === "apps" ? 12 : Math.max(8, Math.min(el.getBoundingClientRect().top, window.innerHeight - rows * 36 - 60)) });
  }
  const hideFlyout = () => {
    window.clearTimeout(opening.current);
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => setFlyout(null), 180);
  };
  /** Opens after a short rest on a row, so passing over the menu doesn't flash panels. A phone has no pointer to rest. */
  const hover = (id: string) =>
    phoneOpen
      ? {}
      : {
          onMouseEnter: (e: { currentTarget: HTMLElement }) => {
            const el = e.currentTarget;
            window.clearTimeout(closing.current);
            window.clearTimeout(opening.current);
            opening.current = window.setTimeout(() => showFlyout(id, el), flying ? 0 : 140);
          },
        };

  async function setBookmarks(bookmarks: typeof mine.bookmarks) {
    setBookmarkError("");
    try {
      await save({ ...mine, bookmarks });
    } catch (e) {
      setBookmarkError((e as Error).message);
    }
  }

  /** Up and Down move between the visible rows. */
  function onKey(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("a, button")].filter((r) => r.offsetParent !== null);
    const next = rows[rows.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
  }

  const entryLink = (e: MenuEntry) => {
    const on = here?.entry.to === e.to;
    const n = count(e);
    return (
      <Link key={e.to} to={e.to} className={`nav-entry ${on ? "on" : ""}`} aria-current={on ? "page" : undefined} onClick={() => (setFlyout(null), onClose())}>
        <span>{t(e.label)}</span>
        {n > 0 && (
          <span className="nav-count" aria-label={t("{n} waiting", { n })}>
            {n > 99 ? "99+" : n}
          </span>
        )}
      </Link>
    );
  };

  const byId = (id: string) => menu.find((g) => g.id === id);
  const all = arranged(menu, mine.order);
  // The group of the open page stays in sight even when it isn't pinned.
  const pinned = all.filter((g) => !mine.unpinned.includes(g.id) || g.id === group);
  const waitingElsewhere = all.some((g) => !pinned.includes(g) && groupCount(g) > 0);
  const bookmarks = mine.bookmarks.filter((b) => {
    const place = placeOf(b.to);
    return !place || can(place.entry.needs);
  });
  const kept = mine.bookmarks.some((b) => b.to === path);

  const panel = (id: string, title: string, children: ReactNode) =>
    flyout?.id === id && (
      <div className={`nav-flyout ${id === "apps" ? "nav-apps" : ""}`} style={{ top: flyout.top }} role="group" aria-label={title} onMouseEnter={() => window.clearTimeout(closing.current)}>
        <div className="nav-flyout-title">
          <strong>{title}</strong>
          <button type="button" className="nav-icon nav-phone-close" onClick={() => setFlyout(null)} aria-label={t("Close")}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    );
  const groupRow = (g: MenuGroup, inline = true) => {
    const Icon = g.icon;
    const opensHere = inline && !icons;
    const isOpen = opensHere && open.includes(g.id);
    const n = groupCount(g);
    return (
      <div key={g.id} className="nav-group" onMouseLeave={hideFlyout}>
        <button
          type="button"
          className={`nav-group-btn ${group === g.id ? "here" : ""} ${group === g.id && !isOpen ? "on" : ""}`}
          aria-current={group === g.id && !isOpen ? "true" : undefined}
          aria-expanded={isOpen || flyout?.id === g.id}
          aria-label={icons ? t(g.label) : undefined}
          {...(isOpen ? {} : hover(g.id))}
          onClick={(e) => {
            if (!opensHere) return showFlyout(g.id, e.currentTarget);
            window.clearTimeout(opening.current);
            setFlyout(null);
            setOpen((o) => (o.includes(g.id) ? o.filter((x) => x !== g.id) : [...o, g.id]));
          }}
        >
          <Icon size={18} aria-hidden="true" />
          {!icons && <span>{t(g.label)}</span>}
          {n > 0 && !isOpen && <span className="nav-dot" aria-label={t("{n} waiting", { n })} />}
          {!icons && <ChevronRight size={15} aria-hidden="true" className={`nav-chevron ${isOpen ? "open" : ""}`} />}
        </button>
        {isOpen && <div className="nav-entries">{g.entries.map(entryLink)}</div>}
        {!isOpen && panel(g.id, t(g.label), g.entries.map(entryLink))}
      </div>
    );
  };
  const opener = (id: string, label: string, Icon: LucideIcon, dot: boolean, children: ReactNode) => (
    <div className="nav-group" onMouseLeave={hideFlyout}>
      <button type="button" className={`nav-group-btn ${flyout?.id === id ? "open" : ""}`} aria-expanded={flyout?.id === id} aria-label={icons ? label : undefined} {...hover(id)} onClick={(e) => showFlyout(id, e.currentTarget)}>
        <Icon size={18} aria-hidden="true" />
        {!icons && <span>{label}</span>}
        {dot && <span className="nav-dot" />}
        {!icons && <ChevronRight size={15} aria-hidden="true" className="nav-chevron" />}
      </button>
      {panel(id, label, children)}
    </div>
  );
  const homeRow = (e: MenuEntry, i: number) => {
    const on = here?.entry.to === e.to;
    const n = count(e);
    const Icon = i === 0 ? byId("home")!.icon : ListChecks;
    const label = i === 0 && e.to === "/" ? t("Home") : t(e.label);
    return (
      <Link key={e.to} to={e.to} className={`nav-group-btn ${on ? "on" : ""}`} aria-current={on ? "page" : undefined} aria-label={icons ? label : undefined} title={icons ? label : undefined} onClick={onClose}>
        <Icon size={18} aria-hidden="true" />
        {!icons && <span>{label}</span>}
        {n > 0 && (icons ? <span className="nav-dot" /> : <b className="nav-count" aria-label={t("{n} waiting", { n })}>{n > 99 ? "99+" : n}</b>)}
      </Link>
    );
  };
  const reports = byId("reports");
  const settings = byId("settings");

  return (
    <aside className={`nav ${icons ? "slim" : ""}`} aria-label={t("Menu")}>
      <div className="nav-head">
        <img src="/logo.jpeg" alt="" width={32} height={32} />
        {!icons && (
          <div className="nav-brand">
            <strong>Exceledge</strong>
            <span>{t("Accounting")}</span>
          </div>
        )}
        <button ref={phoneClose} type="button" className="nav-icon nav-phone-close" onClick={onClose} aria-label={t("Close menu")}>
          <X size={18} />
        </button>
      </div>

      <div className="nav-create">
        <NewMenu options={options} side slim={icons} />
      </div>

      <div className="nav-scroll">
      <nav className="nav-list" aria-label={t("Main")} onKeyDown={onKey}>
        {opener("bookmarks", t("Bookmarks"), Bookmark, false, (
          <>
            {bookmarks.length === 0 && <p className="nav-empty">{t(loadError ? "Your bookmarks could not be loaded." : "Keep the pages you use most here.")}</p>}
            {bookmarks.map((b) => (
              <div key={b.to} className="nav-bookmark">
                <Link to={b.to} className={`nav-entry ${b.to === path ? "on" : ""}`} aria-current={b.to === path ? "page" : undefined} onClick={() => (setFlyout(null), onClose())}>
                  <span>{t(b.label)}</span>
                </Link>
                <button type="button" className="nav-icon" disabled={!loaded} aria-label={t("Remove {name}", { name: t(b.label) })} onClick={() => setBookmarks(mine.bookmarks.filter((x) => x.to !== b.to))}>
                  <X size={15} />
                </button>
              </div>
            ))}
            <button type="button" className="nav-add" disabled={!loaded || kept} onClick={() => setBookmarks([...mine.bookmarks, { label: pageName().slice(0, 80), to: path }])}>
              <Plus size={15} aria-hidden="true" /> {t(kept ? "This page is bookmarked" : "Bookmark this page")}
            </button>
            {bookmarkError && <p className="nav-empty" role="alert">{bookmarkError}</p>}
          </>
        ))}
        {byId("home")?.entries.map(homeRow)}
        {reports && groupRow(reports)}
        {opener("apps", t("All apps"), LayoutGrid, waitingElsewhere, (
          <div className="nav-apps-grid">
            {[...all, ...(reports ? [reports] : []), ...(settings ? [settings] : [])].map((g) => (
              <section key={g.id}>
                <h3>
                  <span className="app-tile" style={{ background: g.color }}><g.icon size={15} aria-hidden="true" /></span>
                  {t(g.label)}
                </h3>
                {g.entries.map(entryLink)}
              </section>
            ))}
          </div>
        ))}
        {pinned.length > 0 && <div className="nav-section">{icons ? <hr /> : t("Pinned")}</div>}
        {pinned.map((g) => groupRow(g))}
      </nav>

      <div className="nav-foot" onKeyDown={onKey}>
        {settings && groupRow(settings, phoneOpen)}
        <div className="nav-foot-row">
        <button type="button" className="nav-group-btn" disabled={!loaded} aria-label={icons ? t("Customise") : undefined} title={icons ? t("Customise") : undefined} onClick={() => (setFlyout(null), onClose(), setCustomising(true))}>
          <SlidersHorizontal size={18} aria-hidden="true" />
          {!icons && <span>{t("Customise")}</span>}
        </button>
        <button type="button" className="nav-group-btn nav-slim" onClick={onSlim} aria-label={t(icons ? "Show menu names" : "Show icons only")} title={t(icons ? "Show menu names" : "Show icons only")}>
          {icons ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
        </button>
        </div>
      </div>
      </div>
      {customising && createPortal(<CustomiseMenu menu={menu} mine={mine} onSave={save} onClose={() => setCustomising(false)} />, document.body)}
    </aside>
  );
}
