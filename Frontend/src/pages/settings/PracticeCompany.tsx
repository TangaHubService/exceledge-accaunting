import { useState } from "react";
import { useFeedback } from "../../components/feedback";
import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { Loadable } from "../../components/ui";
import { date } from "../../lib/format";
import { enterPractice, leavePractice } from "../../lib/practice";
import { useResource, useSession } from "../../lib/session";

type Status = { exists: boolean; inside: boolean; openedAt: string | null };

export function PracticeCompany() {
  const { api, can } = useSession();
  const { confirm, toast } = useFeedback();
  const status = useResource<Status>("/api/v1/platform/practice");
  const [busy, setBusy] = useState(false);

  async function open(restart: boolean) {
    if (restart && !(await confirm({ title: "Start the practice company again?", body: "Everything entered in it is set aside and its API keys and webhooks stop. Your real books are not touched.", confirmLabel: "Start again", danger: true }))) return;
    setBusy(true);
    try {
      await api("/api/v1/platform/practice", { method: "POST", body: JSON.stringify({ restart }) });
      enterPractice();
    } catch (e) {
      toast((e as Error).message, { error: true });
      setBusy(false);
    }
  }

  return (
    <SettingsLayout title="Practice company" subtitle="A separate company with example records, for learning, training staff or testing an integration.">
      <Loadable resource={status}>
        {(s) => (
          <section className="panel panel-body">
            <h2 className="section-title">{s.inside ? "You are in the practice company" : s.exists ? "Your practice company" : "Try things safely"}</h2>
            <p className="muted practice-text">
              Nothing you do in it changes your real books. It never emails anyone and can't take payments. Everyone in your business shares it, with the same access they have in the real company.
              {s.openedAt && ` Opened ${date(s.openedAt)}.`}
            </p>
            <div className="practice-actions">
              {s.inside ? (
                <button type="button" className="btn btn-primary" onClick={() => leavePractice()}>Go back to your real company</button>
              ) : s.exists ? (
                <>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={enterPractice}>Open practice company</button>
                  {can("setup:prepare") && <button type="button" className="btn" disabled={busy} onClick={() => void open(true)}>{busy ? "Getting it ready…" : "Start again with fresh examples"}</button>}
                </>
              ) : can("setup:prepare") ? (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void open(false)}>{busy ? "Getting it ready…" : "Create practice company"}</button>
              ) : (
                <p className="muted">An administrator or accountant can create it.</p>
              )}
            </div>
          </section>
        )}
      </Loadable>
    </SettingsLayout>
  );
}
