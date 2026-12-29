import { useRef, useState } from "react";
import { useFeedback } from "../../components/feedback";
import { SettingsSection } from "../../components/settings/SettingsSection";
import { PageHeader } from "../../components/ui";
import { useCompanyLogo } from "../../lib/company-logo";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";

const BLACK = "#000000";

/** Logo and colour, both printed on the PDFs customers receive. */
function Look() {
  const t = useT();
  const { toast } = useFeedback();
  const { logo, save: saveLogo, canEdit } = useCompanyLogo();
  const style = usePreferences("form-style", {});
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const saved = String(style.values.color || BLACK);
  const color = draft ?? saved;

  async function run(work: () => Promise<void>, done: string) {
    setBusy(true);
    try {
      await work();
      toast(done);
    } catch (e) {
      toast((e as Error).message, { error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="ee-settings-card">
      <header className="ee-settings-card-head">
        <h2>{t("Logo and colour")}</h2>
        <p>{t("Printed at the top of invoices, statements and the other documents you send.")}</p>
      </header>
      <div className="ee-settings-row">
        <div className="ee-settings-row-label">{t("Logo")}</div>
        <div className="form-style-logo">
          {logo ? <img src={logo} alt={t("Company logo")} /> : <span className="muted">{t("No logo yet")}</span>}
          {canEdit && (
            <>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => input.current?.click()}>
                {logo ? t("Change logo") : t("Add logo")}
              </button>
              {logo && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void run(() => saveLogo(null), t("Logo removed"))}>
                  {t("Remove")}
                </button>
              )}
              <input
                ref={input}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void run(() => saveLogo(file), t("Logo saved"));
                }}
              />
            </>
          )}
        </div>
      </div>
      <div className="ee-settings-row">
        <div className="ee-settings-row-label">{t("Colour of the title and line")}</div>
        <div className="form-style-logo">
          <input type="color" aria-label={t("Colour of the title and line")} value={color} disabled={!style.canEdit || busy} onChange={(e) => setDraft(e.target.value)} />
          <span className="muted">{color}</span>
          {draft && draft !== saved && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await style.save({ ...style.values, color: draft });
                  setDraft(null);
                }, t("Colour saved"))
              }
            >
              {t("Save")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

export function FormStyles() {
  return (
    <>
      <PageHeader title="Invoice design" description="How your invoices look and read when they are printed or emailed." />
      <Look />
      <SettingsSection id="form-style" title="Wording" rows={[
        { key: "heading", label: "Heading", kind: "text", value: "", empty: "Invoice", hint: "The word before the invoice number." },
        { key: "message", label: "Message to the customer", kind: "longtext", value: "", empty: "None" },
        { key: "footer", label: "Footer", kind: "text", value: "", empty: "Invoice number only" },
        { key: "hideDiscount", label: "Leave out the discount column when there is no discount", kind: "toggle", value: false },
        { key: "hideCustomerTin", label: "Leave out the customer's TIN", kind: "toggle", value: false },
      ]} />
      <SettingsSection id="sales-payments" title="Payment" rows={[{ key: "instructions", label: "Payment instructions", kind: "longtext", value: "", empty: "None", hint: "Printed under the totals." }]} />
    </>
  );
}
