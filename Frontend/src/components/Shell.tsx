import { Bell, HelpCircle, Menu as MenuIcon, Search, WifiOff } from "lucide-react";
import { inPractice, leavePractice } from "../lib/practice";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { NOTIFICATIONS_CHANGED } from "../lib/approvals";
import { DATE_STYLES, setDateStyle } from "../lib/format";
import { setCompanyLanguage, useT } from "../lib/i18n";
import { isForm, placeOf, visibleTabs } from "../lib/menu";
import { usePreferences } from "../lib/preferences";
import { DocumentViewer } from "./DocumentViewer";
import { IdleSignOut } from "./IdleSignOut";
import { Link, setQueryParam, useLocation } from "../lib/router";
import { useResource, useSession } from "../lib/session";
import { CompanySwitcher } from "./CompanySwitcher";
import { NewMenu } from "./NewMenu";
import { ErrorBoundary } from "./ErrorBoundary";
import { HelpDrawer } from "./ribbon/HelpDrawer";
import { NotificationsPopover } from "./ribbon/NotificationsPopover";
import { TasksDrawer } from "./ribbon/TasksDrawer";
import { UserProfileMenu } from "./ribbon/UserProfileMenu";
import { SearchWorkspace } from "./SearchWorkspace";
import { type MenuCounts, Sidebar, useSlimMenu } from "./Sidebar";
import { AddTaskDrawer } from "./txn/SidePanels";

type Overlay = "help" | "notifications" | "profile" | null;

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

function initials(email: string | undefined) {
  const parts = (email ?? "").split("@")[0]!.split(/[._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const { email, can } = useSession();
  const { path, query } = useLocation();
  const purchaseOrders = usePreferences("expenses-po", { use: true }).values.use !== false;
  const projects = usePreferences("adv-projects", { projects: true }).values.projects !== false;
  const menuOptions = useMemo(() => ({ purchaseOrders, projects }), [purchaseOrders, projects]);
  const other = usePreferences("adv-other", { dateFormat: DATE_STYLES[0], inactive: "Never" }).values;
  const companyLanguage = String(usePreferences("adv-language", { language: "" }).values.language ?? "");
  useEffect(() => setCompanyLanguage(companyLanguage), [companyLanguage]);
  // Set while drawing, and the page below is redrawn under a new key, so every date changes at once.
  const dateStyle = setDateStyle(String(other.dateFormat));
  const [slim, toggleSlim] = useSlimMenu();
  const [phoneMenu, setPhoneMenu] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const bell = useRef<HTMLButtonElement>(null);
  const profile = useRef<HTMLButtonElement>(null);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const counts = useResource<MenuCounts>("/api/v1/workspace/menu-counts");
  const unreadCount = useResource<{ count?: number; unread?: number } | number>(can("platform:view") ? "/api/v1/books/notifications/unread-count" : null);
  const unread = typeof unreadCount.data === "number" ? unreadCount.data : (unreadCount.data?.count ?? unreadCount.data?.unread ?? 0);

  const reloadCounts = counts.reload;
  const reloadUnread = unreadCount.reload;
  useEffect(() => {
    const reload = () => (reloadUnread(), reloadCounts());
    window.addEventListener(NOTIFICATIONS_CHANGED, reload);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, reload);
  }, [reloadUnread, reloadCounts]);

  const firstPath = useRef(path);
  useEffect(() => {
    setPhoneMenu(false);
    setSearchOpen(false);
    setOverlay(null);
    if (firstPath.current !== path) reloadCounts();
    firstPath.current = path;
  }, [path, reloadCounts]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      setOverlay(null);
      setSearchOpen(true);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const closePhoneMenu = useCallback(() => setPhoneMenu(false), []);
  const closeOverlay = useCallback(() => setOverlay(null), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const toggle = (next: Overlay) => setOverlay((o) => (o === next ? null : next));

  const place = placeOf(path);
  const tabs = place && !isForm(path) ? visibleTabs(place.entry, can) : [];
  // A single record (one customer, one asset) is not one of the tabs' own pages.
  const showTabs = tabs.length > 1 && tabs.some((x) => x.to === path);

  // What a bookmark of this page is called: its menu name, or the heading of a single record or form.
  const pageName = () => (tabs.find((x) => x.to === path)?.label ?? (place?.entry.to === path ? place.entry.label : document.querySelector("#main-content h1")?.textContent?.trim())) || place?.entry.label || "Page";

  return (
    <div className={`ee-app shell ${slim ? "slim" : ""} ${phoneMenu ? "nav-open" : ""}`}>
      <a href="#main-content" className="skip-link">
        {t("Skip to main content")}
      </a>
      <Sidebar slim={slim} onSlim={toggleSlim} phoneOpen={phoneMenu} onClose={closePhoneMenu} counts={counts.data} options={menuOptions} pageName={pageName} />
      <div className="shell-scrim" onClick={closePhoneMenu} aria-hidden="true" />

      <div className="ee-main">
        {inPractice() && (
          <div className="practice-bar no-print" role="status">
            <span><strong>{t("Practice company")}</strong><span className="practice-more"> · {t("Nothing here changes your real books")}</span></span>
            <button type="button" onClick={() => leavePractice()}>{t("Leave")}</button>
          </div>
        )}
        <header className="topbar">
          <button type="button" className="ee-icon-btn topbar-menu" onClick={() => setPhoneMenu(true)} aria-label={t("Open menu")} aria-expanded={phoneMenu}>
            <MenuIcon size={20} />
          </button>
          <CompanySwitcher />
          <button
            type="button"
            className="topbar-search"
            aria-label={t("Search")}
            onClick={() => {
              setOverlay(null);
              setSearchOpen(true);
            }}
          >
            <Search size={17} aria-hidden="true" />
            <span>{t("Search customers, documents, amounts or pages")}</span>
          </button>
          <div className="topbar-end">
            {!online && (
              <span className="ee-offline" role="status">
                <WifiOff size={14} aria-hidden="true" /> {t("Offline")}
              </span>
            )}
            <NewMenu options={menuOptions} />
            <button ref={bell} type="button" className="ee-icon-btn ee-bell" title={t("Notifications")} aria-label={t("Notifications, {n} unread", { n: unread })} aria-expanded={overlay === "notifications"} onClick={() => toggle("notifications")}>
              <Bell size={20} />
              {unread > 0 ? <span className="ee-badge">{unread > 99 ? "99+" : unread}</span> : null}
            </button>
            <button type="button" className="ee-icon-btn topbar-help" title={t("Help")} aria-label={t("Help")} aria-expanded={overlay === "help"} onClick={() => toggle("help")}>
              <HelpCircle size={20} />
            </button>
            <button ref={profile} type="button" className="ee-user-btn" title={t("Account")} aria-label={t("Account")} aria-expanded={overlay === "profile"} onClick={() => toggle("profile")}>
              <span className="ee-avatar" aria-hidden="true">
                {initials(email)}
              </span>
            </button>
          </div>
        </header>

        {showTabs && (
          <nav className="page-tabs no-print" aria-label={t(place!.entry.label)}>
            {tabs.map((x) => (
              <Link key={x.to} to={x.to} className={x.to === path ? "on" : ""} aria-current={x.to === path ? "page" : undefined}>
                {t(x.label)}
              </Link>
            ))}
          </nav>
        )}
        <div className="ee-workspace">
          <main className="ee-content" id="main-content" tabIndex={-1}>
            <ErrorBoundary key={dateStyle} resetKey={path}>{children}</ErrorBoundary>
          </main>
        </div>
      </div>

      <DocumentViewer />
      <IdleSignOut after={String(other.inactive)} />
      <ErrorBoundary quiet resetKey={`${path}${searchOpen}${overlay}`}>
      <SearchWorkspace open={searchOpen} onClose={closeSearch} options={menuOptions} />
      <TasksDrawer open={query.get("tasks") === "open"} onClose={() => setQueryParam("tasks", null)} onAdd={() => setQueryParam("task", "new")} />
      {query.get("task") === "new" ? <AddTaskDrawer onClose={() => setQueryParam("task", null)} /> : null}
      <HelpDrawer open={overlay === "help"} onClose={closeOverlay} options={menuOptions} />
      <NotificationsPopover open={overlay === "notifications"} onClose={closeOverlay} anchorRef={bell} />
      <UserProfileMenu open={overlay === "profile"} onClose={closeOverlay} anchorRef={profile} />
      </ErrorBoundary>
    </div>
  );
}
