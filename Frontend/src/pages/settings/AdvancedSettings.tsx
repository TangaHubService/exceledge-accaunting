import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { SettingsSection } from "../../components/settings/SettingsSection";
import { SettingsToggle } from "../../components/settings/SettingsToggle";
import { useFeedback } from "../../components/feedback";
import { useCoaSettings } from "../../lib/coa-settings";
import { useCompany } from "../../lib/company";
import { DATE_STYLES } from "../../lib/format";
import { Link } from "../../lib/router";
import { useResource } from "../../lib/session";

function Fact({ label, value, to = "/setup" }: { label: string; value: string; to?: string }) {
  return (
    <div className="ee-settings-row">
      <div>
        <div className="ee-settings-row-label">{label}</div>
        <div className="ee-settings-row-value">{value}</div>
      </div>
      <Link to={to} className="ee-link-btn">Change</Link>
    </div>
  );
}

type Snapshot = { businessInfo: { accountingBasis?: string } | null };

export function AdvancedSettings() {
  const company = useCompany();
  const info = useResource<Snapshot>("/api/v1/setup/snapshot").data?.businessInfo;
  const coa = useCoaSettings();
  const { toast } = useFeedback();
  const year = company.snapshot?.years.find((y) => y.isCurrent) ?? company.snapshot?.years[0];
  const basis = info?.accountingBasis ?? "";
  async function setNumbers(on: boolean) {
    try {
      await coa.setUseAccountNumbers(on);
      toast(on ? "Account numbers turned on" : "Account numbers turned off");
    } catch (e) {
      toast((e as Error).message, { error: true });
    }
  }

  return (
    <SettingsLayout title="Advanced" subtitle="Manage accounting preferences and company configuration.">
      <section className="ee-settings-card">
        <header className="ee-settings-card-head"><h2>Accounting</h2><p>These control the books, so they are changed in company setup.</p></header>
        <Fact label="First month of financial year" value={year ? new Date(year.startDate).toLocaleDateString("en", { month: "long", timeZone: "UTC" }) : "Not set"} />
        <Fact label="Accounting method" value={basis ? basis.charAt(0) + basis.slice(1).toLowerCase().replace("_", " ") : "Not set"} />
        <Fact label="Close the books" value="Periods are closed one at a time" />
      </section>
      <section className="ee-settings-card">
        <header className="ee-settings-card-head"><h2>Chart of accounts</h2></header>
        <div className="ee-settings-row">
          <div className="ee-settings-row-label">Enable account numbers</div>
          <SettingsToggle label="Enable account numbers" on={coa.useAccountNumbers} disabled={!coa.loaded} onChange={(on) => void setNumbers(on)} />
        </div>
      </section>
        <SettingsSection id="adv-categories" title="Categories" rows={[
          { key: "classes", label: "Track classes", kind: "toggle", value: false, hint: "Adds a class to every line, for profit by part of the business." },
          { key: "warnClass", label: "Warn me when a line has no class", kind: "toggle", value: false },
          { key: "locations", label: "Track locations", kind: "toggle", value: false, hint: "Adds a location to every transaction, for profit by branch or shop." },
          { key: "manage", label: "Classes, locations and projects", kind: "link", value: "Manage", to: "/dimensions" },
        ]} />
        <SettingsSection id="adv-automation" title="Automation" rows={[
          { key: "prefill", label: "Start new bills from the supplier's last bill", kind: "toggle", value: false, hint: "Fills in the same lines, for you to check before saving." },
          { key: "unbilled", label: "Invoice unbilled time and costs by itself", kind: "select", value: "Off", options: ["Off", "Every Monday", "First day of the month"], hint: "Makes and posts one invoice per customer that day. Anything that still needs a tax code is left for you, and you get a notification." },
          { key: "autoPay", label: "Use supplier credits on new bills", kind: "toggle", value: false, hint: "Takes credits and unused payments off each new bill, oldest first." },
          { key: "recurring", label: "Recurring transactions", kind: "link", value: "Manage", to: "/accounting/recurring-transactions" },
          { key: "rules", label: "Bank rules", kind: "link", value: "Manage", to: "/banking/rules" },
        ]} />
        <SettingsSection id="adv-projects" title="Projects" rows={[
          { key: "projects", label: "Use projects", kind: "toggle", value: true, hint: "Turn off to take Projects out of the menu. Existing projects are kept." },
        ]} />
        <SettingsSection id="adv-language" title="Language" rows={[
          { key: "language", label: "Language for the company", kind: "select", value: "English", options: ["English", "Kinyarwanda", "French"], hint: "Anyone can choose their own under their account. Menus, lists and the dashboard are translated; other pages follow." },
        ]} />
      <section className="ee-settings-card">
        <header className="ee-settings-card-head"><h2>Currency</h2></header>
        <Fact label="Home currency" value={company.currency} />
      </section>
        <SettingsSection id="adv-other" title="Other preferences" rows={[
          { key: "dateFormat", label: "Date format", kind: "select", value: DATE_STYLES[0], options: [...DATE_STYLES], hint: "How dates are shown in lists and reports. Date boxes follow your device." },
          { key: "cheque", label: "Refuse a cheque number used before", kind: "toggle", value: true, hint: "Checked on the same bank account." },
          { key: "journal", label: "Warn me when a journal number is used again", kind: "toggle", value: false },
          { key: "inactive", label: "Sign people out after no activity for", kind: "select", value: "Never", options: ["Never", "30 minutes", "1 hour", "3 hours"], hint: "Warns a minute before. Unsaved work is lost." },
        ]} />
    </SettingsLayout>
  );
}
