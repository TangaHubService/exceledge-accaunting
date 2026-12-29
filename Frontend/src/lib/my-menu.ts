import { useCallback, useState } from "react";
import { FIXED_GROUPS, type MenuGroup } from "./menu";
import { useResource, useSession } from "./session";

export type Bookmark = { label: string; to: string };
/** Groups are remembered as an order and what was taken out, so a group added later still shows. */
export type MyMenu = { order: string[]; unpinned: string[]; bookmarks: Bookmark[] };
const NOTHING_CHOSEN: MyMenu = { order: [], unpinned: [], bookmarks: [] };

/** One person's own menu choices in this company, saved on the server so they follow them to any device. */
export function useMyMenu() {
  const { api } = useSession();
  const res = useResource<Array<Partial<MyMenu> & { id: string }>>("/api/v1/workspace/records/menu");
  const [local, setLocal] = useState<MyMenu | null>(null);
  const mine: MyMenu = local ?? { ...NOTHING_CHOSEN, ...res.data?.find((r) => r.id === "mine") };
  const save = useCallback(
    async (next: MyMenu) => {
      const body = { order: next.order, unpinned: next.unpinned, bookmarks: next.bookmarks };
      await api("/api/v1/workspace/records/menu/mine", { method: "PUT", body: JSON.stringify(body) });
      setLocal(body);
    },
    [api],
  );
  // Until the saved choices are here, saving would overwrite them.
  return { mine, save, loaded: res.data !== undefined, error: res.error };
}

/** The groups a person can arrange, in their order; ones they never placed keep their usual place at the end. */
export function arranged(menu: MenuGroup[], order: string[]) {
  const place = (g: MenuGroup) => (order.includes(g.id) ? order.indexOf(g.id) : order.length);
  return menu.filter((g) => !FIXED_GROUPS.includes(g.id)).sort((a, b) => place(a) - place(b));
}
