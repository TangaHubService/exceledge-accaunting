import { Bell, CheckCheck, X } from "lucide-react";
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../../lib/i18n";
import { type AppNotification, entityHref, NOTIFICATIONS_CHANGED } from "../../lib/approvals";
import { dateTime } from "../../lib/format";
import { navigate } from "../../lib/router";
import { useResource, useSession } from "../../lib/session";
import { useFeedback } from "../feedback";

const SW = 1.5;

type Props = {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
};

export function NotificationsPopover({ open, onClose, anchorRef }: Props) {
  const { api } = useSession();
  const { toast } = useFeedback();
  const t = useT();
  const notes = useResource<AppNotification[]>(open ? "/api/v1/books/notifications" : null);
  const [busy, setBusy] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    function onClick(e: MouseEvent) {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  async function read(path: string) {
    setBusy(true);
    try {
      await api(`/api/v1/books/notifications/${path}`, { method: "POST", body: "{}" });
      notes.reload();
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }
  function openNote(n: AppNotification) {
    if (!n.read) void read(`${n.id}/read`);
    onClose();
    navigate(entityHref(n.entityType, n.entityId) ?? "/notifications");
  }
  const unread = (notes.data ?? []).filter((n) => !n.read).length;

  const anchor = anchorRef.current?.getBoundingClientRect();
  const style: CSSProperties = anchor
    ? {
        top: Math.round(anchor.bottom + 8),
        right: Math.max(12, Math.round(window.innerWidth - anchor.right)),
      }
    : { top: 56, right: 72 };

  return createPortal(
    <div
      ref={panelRef}
      className="ee-notif-popover"
      style={style}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ee-notif-title"
    >
      <header className="ee-notif-head">
        <div className="ee-notif-title-row">
          <Bell size={18} strokeWidth={SW} className="ee-notif-title-icon" aria-hidden="true" />
          <h2 id="ee-notif-title">{t("Notifications")}</h2>
        </div>
        <button type="button" className="ee-customise-close" onClick={onClose} aria-label="Close">
          <X size={18} strokeWidth={SW} />
        </button>
      </header>

      {unread > 0 && (
        <div className="ee-notif-actions">
          <button type="button" className="ee-notif-action" disabled={busy} onClick={() => void read("read-all")}>
            <CheckCheck size={15} strokeWidth={SW} aria-hidden="true" />
            {t("Mark all as read")}
          </button>
        </div>
      )}

      <div className="ee-notif-body">
        {notes.error ? (
          <p className="ee-notif-empty" role="alert">{notes.error}</p>
        ) : !notes.data ? (
          <p className="ee-notif-empty" role="status">{t("Loading…")}</p>
        ) : notes.data.length === 0 ? (
          <div className="ee-notif-empty">
            <h3>{t("Nothing to show yet")}</h3>
            <p>{t("Approvals waiting for you, returned journals and other alerts will appear here.")}</p>
          </div>
        ) : (
          <ul className="ee-notif-list">
            {notes.data.slice(0, 8).map((n) => (
              <li key={n.id}>
                <button type="button" className={n.read ? "" : "unread"} onClick={() => openNote(n)}>
                  <strong>{n.title}</strong>
                  <span>{n.body}</span>
                  <small>{n.read ? "" : `${t("New")} · `}{dateTime(n.createdAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <footer className="ee-notif-foot">
        <button
          type="button"
          className="ee-notif-prefs"
          onClick={() => {
            onClose();
            navigate("/notifications");
          }}
        >
          {t("See all notifications")}
        </button>
      </footer>
    </div>,
    document.body,
  );
}
