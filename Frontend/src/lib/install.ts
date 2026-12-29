import { useSyncExternalStore } from "react";

/** Browsers that can install the app announce it once, soon after loading, so the offer is caught here and kept. */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export function prepareInstall() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    offer = e as InstallEvent;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    changed();
  });
  // Only the built app: while developing, kept files would hide changes.
  if (import.meta.env.PROD && "serviceWorker" in navigator) window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => undefined));
}

const installed = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** "ask": the browser can install it now. "manual": iPhones, where the person does it from the Share menu. */
export function useInstall() {
  const ready = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => offer);
  return {
    way: installed() ? null : ready ? ("ask" as const) : isApple() ? ("manual" as const) : null,
    install: async () => {
      const e = offer;
      offer = null;
      changed();
      await e?.prompt();
    },
  };
}
