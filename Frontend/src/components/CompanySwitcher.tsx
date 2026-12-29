import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCompany } from "../lib/company";
import { erpLinks } from "../lib/config";
import { useT } from "../lib/i18n";
import { inPractice } from "../lib/practice";
import { storeToken, useResource, useSession } from "../lib/session";
import { useFeedback } from "./feedback";

type Choice = { organizationId: number; name: string; current: boolean };

/** Changing company needs a new sign-in token, which only the ERP can issue. */
export function CompanySwitcher() {
  const t = useT();
  const { token } = useSession();
  const { toast } = useFeedback();
  const company = useCompany();
  const list = useResource<Choice[]>("/api/v1/workspace/companies");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const others = (list.data ?? []).filter((c) => !c.current);
  const name = company.name || list.data?.find((c) => c.current)?.name || t("Your company");

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function change(to: Choice) {
    setBusy(true);
    try {
      const res = await fetch(erpLinks.switchOrganization, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ organizationId: to.organizationId }) });
      const body = (await res.json().catch(() => null)) as { accessToken?: string; token?: string; refreshToken?: string } | null;
      const next = body?.accessToken ?? body?.token;
      if (!res.ok || !next) throw new Error();
      storeToken(next, localStorage.getItem("erp_jwt") !== null, body?.refreshToken);
      // A full load, so nothing from the last company can stay on screen.
      window.location.assign("/");
    } catch {
      setBusy(false);
      toast(t("Couldn't open {name}. You are still in {current}.", { name: to.name, current: name }), { error: true });
    }
  }

  // With one company there is nothing to choose, so it is only a name.
  if (inPractice() || !others.length) return <span className="co-name" title={name}>{name}</span>;
  return (
    <div className="co-switch" ref={box}>
      <button type="button" className="co-name" aria-expanded={open} title={name} onClick={() => setOpen((o) => !o)}>
        <span>{name}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="co-list" role="group" aria-label={t("Change company")}>
          <div className="co-current">
            <Check size={15} aria-hidden="true" /> {name}
          </div>
          {others.map((c) => (
            <button key={c.organizationId} type="button" disabled={busy} onClick={() => void change(c)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
