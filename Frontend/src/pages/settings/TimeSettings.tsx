import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { SettingsSection } from "../../components/settings/SettingsSection";

export function TimeSettings() {
  return (
    <SettingsLayout title="Time" subtitle="Manage your work week and timesheet preferences.">
        <SettingsSection id="time-general" title="General" description="Set the starting day for your weekly time records." rows={[
          { key: "firstDay", label: "First day of work week", kind: "select", value: "Sunday", options: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], hint: "Weekly timesheets start on this day, and all of a timesheet's days must fall in that week" },
        ]} />
        <SettingsSection id="time-sheet" title="Timesheet" description="Choose the fields and billing options available on timesheets." rows={[
          { key: "service", label: "Show service field", kind: "toggle", value: true, hint: "Pick a service from Products and services on each time entry; its price is the default hourly rate" },
          { key: "billable", label: "Allow time to be billable", kind: "toggle", value: true, hint: "Mark time billable to a customer, then add it to that customer's invoice. Each entry is billed once." },
        ]} />
    </SettingsLayout>
  );
}
