import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { type SettingRow, SettingsSection } from "../../components/settings/SettingsSection";
import { Loadable } from "../../components/ui";
import { useResource } from "../../lib/session";

export type AiStatus = { available: boolean; receiptReading: boolean; assistant: boolean };

export function AiSettings() {
  const status = useResource<AiStatus>("/api/v1/assistant/status");
  return (
    <SettingsLayout title="AI helpers" subtitle="Both are off until you turn them on. They use Claude, a service run by Anthropic, outside this system.">
      <Loadable resource={status}>
        {(s) => {
          const rows: SettingRow[] = [
            { key: "receiptReading", label: "Read receipts", kind: "toggle", value: false, soon: !s.available, hint: "Sends a receipt's photo or PDF and your category names to Anthropic, and fills in the expense for you to check." },
            { key: "assistant", label: "Assistant", kind: "toggle", value: false, soon: !s.available, hint: "Sends people's questions, and the reports needed to answer them, to Anthropic. Reports can hold customer and supplier names. Each person only gets answers from reports they may open." },
          ];
          return (
            <>
              <SettingsSection id="ai" title="AI helpers" description="Neither can post, change or delete anything in your books." rows={rows} />
              {!s.available && <p className="notice info">Not available yet. No AI account is connected to this server.</p>}
            </>
          );
        }}
      </Loadable>
    </SettingsLayout>
  );
}
