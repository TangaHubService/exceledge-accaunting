import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { SettingsSection } from "../../components/settings/SettingsSection";

// The old screen saved the defaults of rows that weren't available yet, so settings whose default changed use new
// keys (itemsTable, billTags) rather than inherit a value nobody chose.
export function ExpensesSettings() {
  return (
    <SettingsLayout title="Expenses" subtitle="Manage bills, purchasing and supplier communication.">
      <SettingsSection id="expenses-bills" title="Bills and expenses" rows={[
        { key: "itemsTable", label: "Show items table on expense and purchase forms", kind: "toggle", value: true, hint: "The Item details grid on bills, purchase orders and supplier credits" },
        { key: "billTags", label: "Show Tags field on expense and purchase forms", kind: "toggle", value: false, hint: "Label bills and filter the bills list by label" },
        { key: "byCustomer", label: "Track expenses and items by customer", kind: "toggle", value: false, hint: "Put a customer on bill lines; the customer's page lists their costs" },
        { key: "billable", label: "Make expenses and items billable", kind: "toggle", value: false, hint: "Mark bill lines billable, then add them to that customer's next invoice. Needs tracking by customer." },
        { key: "terms", label: "Default bill payment terms", kind: "select", value: "", options: ["", "Due on receipt", "Net 15", "Net 30", "Net 60"], hint: "Used when the supplier has no terms of its own" },
      ]} />
      <div className="ee-settings-grid-2">
        <SettingsSection id="expenses-po" title="Purchase orders" rows={[
          { key: "use", label: "Use purchase orders", kind: "toggle", value: true, hint: "Off: new purchase orders can't be created; existing ones can still be billed" },
        ]} />
        <SettingsSection id="expenses-messages" title="Messages" rows={[
          { key: "email", label: "Default email message sent with purchase orders and bill payments", kind: "longtext", value: "", empty: "Standard wording" },
        ]} />
      </div>
    </SettingsLayout>
  );
}
