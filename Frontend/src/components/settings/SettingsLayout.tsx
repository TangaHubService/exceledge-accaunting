import type { ReactNode } from "react";
import { useSession } from "../../lib/session";
import { PageHeader } from "../ui";

/** One settings page inside the app's own menu. People who may only look see that said once, at the top. */
export function SettingsLayout({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: ReactNode; footer?: ReactNode }) {
  const { can } = useSession();
  return (
    <div className="settings-page">
      <PageHeader title={title} description={subtitle} />
      {!can("setup:prepare") && <p className="notice info">You can look at these settings. Only an administrator or accountant can change them.</p>}
      <div className="ee-settings-content">{children}</div>
      {footer}
    </div>
  );
}
