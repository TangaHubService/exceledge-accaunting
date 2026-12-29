import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { Link } from "../../lib/router";
import { useCompany } from "../../lib/company";

export function UsageSettings() {
  const { accounts, loading } = useCompany();

  return (
    <SettingsLayout title="Usage" subtitle="See how much this company holds.">
      <section className="ee-settings-card">
        <header className="ee-settings-usage-head">
          <h2>
            Users
          </h2>
        </header>
        <Link to="/users" className="ee-link-btn">
          Manage users
        </Link>
        <p className="ee-settings-hint">People and their roles are managed in Excel Edge ERP.</p>
      </section>

      <section className="ee-settings-card">
        <header className="ee-settings-usage-head">
          <h2>
            Chart of accounts
          </h2>
          <div className="ee-settings-usage-meta">
            <strong>{loading ? "…" : accounts.length} accounts</strong>
          </div>
        </header>
        <Link to="/accounting/chart-of-accounts" className="ee-link-btn">
          View chart of accounts
        </Link>
        <p className="ee-settings-hint">Active and inactive accounts are both counted.</p>
      </section>
    </SettingsLayout>
  );
}
