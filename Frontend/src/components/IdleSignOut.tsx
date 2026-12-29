import { useEffect, useState } from "react";
import { useT } from "../lib/i18n";
import { useSession } from "../lib/session";

const KEY = "ee.lastActivity";
const MINUTES: Record<string, number> = { "30 minutes": 30, "1 hour": 60, "3 hours": 180 };
const WARN_MS = 60_000;

const touch = () => {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* private mode: only this tab counts */
  }
};

/** Signs out after the time the company chose. Activity in any open tab counts, so one tab never ends another's work. */
export function IdleSignOut({ after }: { after: string }) {
  const t = useT();
  const { signOut } = useSession();
  const [left, setLeft] = useState<number | null>(null);
  const limit = (MINUTES[after] ?? 0) * 60_000;
  useEffect(() => {
    if (!limit) return setLeft(null);
    touch();
    let last = Date.now();
    // Written at most every five seconds; typing shouldn't write on every key.
    const active = () => {
      if (Date.now() - last < 5000) return;
      last = Date.now();
      touch();
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, active, { passive: true }));
    const timer = setInterval(() => {
      let seen = last;
      try {
        seen = Math.max(last, Number(localStorage.getItem(KEY)) || 0);
      } catch {
        /* this tab's own activity is enough */
      }
      const remaining = limit - (Date.now() - seen);
      if (remaining <= 0) return signOut();
      setLeft(remaining <= WARN_MS ? Math.ceil(remaining / 1000) : null);
    }, 1000);
    return () => {
      clearInterval(timer);
      events.forEach((e) => window.removeEventListener(e, active));
    };
  }, [limit, signOut]);
  if (left === null) return null;
  return (
    <div className="toast" role="alertdialog" aria-live="assertive" style={{ position: "fixed", right: 24, bottom: 24, zIndex: 400, display: "flex", gap: 14, alignItems: "center" }}>
      <span>{t("You'll be signed out in {n} seconds", { n: left })}</span>
      <button type="button" className="btn btn-sm" autoFocus onClick={() => (touch(), setLeft(null))}>
        {t("Stay signed in")}
      </button>
    </div>
  );
}
