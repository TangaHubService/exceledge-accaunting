import { useEffect, useState } from "react";
import { useT } from "./i18n";
import { useSession } from "./session";
import type { UsersPayload } from "./users";

/** One lookup per sign-in, shared by every screen that names people. */
let cached: { token: string; names: Promise<Map<number, string>> } | null = null;

/**
 * Names for the user numbers kept on records. The ERP holds the names, so when it can't be reached, or this person
 * may not see the team, the number is shown instead.
 */
export function useUserNames() {
  const { token, api, can, userId, email } = useSession();
  const t = useT();
  const allowed = can("setup:view");
  const [names, setNames] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    if (!allowed) return;
    let live = true;
    if (cached?.token !== token) {
      const entry = {
        token,
        names: api<UsersPayload>("/api/v1/users").then(
          (r) => new Map((r.users ?? []).map((u) => [Number(u.id), u.name || u.email])),
          () => {
            // Try again on the next screen.
            if (cached === entry) cached = null;
            return new Map<number, string>();
          },
        ),
      };
      cached = entry;
    }
    void cached!.names.then((m) => live && setNames(m));
    return () => {
      live = false;
    };
  }, [token, allowed, api]);

  return (id: number | null | undefined) => {
    if (id === null || id === undefined) return "—";
    if (id === 0) return t("Automatic");
    return names.get(id) ?? (id === userId && email ? email : t("User {n}", { n: id }));
  };
}
