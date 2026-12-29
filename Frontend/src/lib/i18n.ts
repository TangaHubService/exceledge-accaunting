import { useSyncExternalStore } from "react";
import { fr } from "../i18n/fr";
import { rw } from "../i18n/rw";

/** The English text is the key, so a phrase without a translation still reads properly. */
export const LANGUAGES = { en: "English", rw: "Ikinyarwanda", fr: "Français" } as const;
export type Language = keyof typeof LANGUAGES;

const KEY = "ee.language";
const BOOKS: Record<Language, Record<string, string>> = { en: {}, rw, fr };
const listeners = new Set<() => void>();

function read(): Language {
  try {
    const saved = localStorage.getItem(KEY);
    return saved && saved in LANGUAGES ? (saved as Language) : "en";
  } catch {
    return "en";
  }
}

let current = read();
if (typeof document !== "undefined") document.documentElement.lang = current;

export function setLanguage(next: Language) {
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* the choice lasts until the page is closed */
  }
  document.documentElement.lang = next;
  listeners.forEach((l) => l());
}

/** The company's language, for anyone who hasn't chosen their own. Not stored, so changing it reaches them too. */
export function setCompanyLanguage(name: string) {
  const code = ({ English: "en", Kinyarwanda: "rw", French: "fr" } as Record<string, Language>)[name];
  try {
    if (!code || localStorage.getItem(KEY)) return;
  } catch {
    return;
  }
  if (code === current) return;
  current = code;
  document.documentElement.lang = code;
  listeners.forEach((l) => l());
}

export const language = () => current;

/** `t("{n} waiting", { n: 3 })` */
export function t(text: string, values?: Record<string, string | number>) {
  const found = BOOKS[current][text] ?? text;
  return values ? found.replace(/\{(\w+)\}/g, (all, k: string) => (k in values ? String(values[k]) : all)) : found;
}

/** Use in a component so it redraws when the language changes. */
export function useT() {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  return t;
}
