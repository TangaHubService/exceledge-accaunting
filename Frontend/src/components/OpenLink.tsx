import type { ReactNode } from "react";
import { navigate, useLocation } from "../lib/router";

/** `INVOICE:id` or `JOURNAL:id` opens over the current page; an address starting with / goes there. */
export function openHref(to: string, path: string, query: URLSearchParams) {
  if (to.startsWith("/")) return to;
  const params = new URLSearchParams(query);
  params.set("open", to);
  return `${path}?${params}`;
}

/** Opens a document over the page being read, so a report stays where it was. A real link: it can be copied or opened in a new tab. */
export function OpenLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const { path, query } = useLocation();
  return (
    <a
      href={openHref(to, path, query)}
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        // A step in the history, so Back closes the document and returns to the report as it was.
        navigate(openHref(to, path, query), { keepScroll: !to.startsWith("/") });
      }}
    >
      {children}
    </a>
  );
}
