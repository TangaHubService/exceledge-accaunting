import { useState } from "react";
import { PriceRules } from "../../components/settings/PriceRules";
import { SettingsLayout } from "../../components/settings/SettingsLayout";
import { SettingsSection } from "../../components/settings/SettingsSection";
import { usePreferences } from "../../lib/preferences";

// Settings that used to be shown but not saved were stored with their old defaults, so ones whose default changed
// use new keys (invoiceTags, revenueRecognition, emailFormat, dailyDigest) rather than inherit a value nobody chose.
export function SalesSettings() {
  const products = usePreferences("sales-products", { priceRules: false });
  const [priceRulesOn, setPriceRulesOn] = useState<boolean | null>(null);
  const showRules = priceRulesOn ?? products.values.priceRules === true;
  return (
    <SettingsLayout title="Sales" subtitle="Manage sales forms, payments and product preferences.">
      <div className="ee-settings-grid-2">
        <SettingsSection id="sales-form" title="Sales form content" description="Customize the information and fields that appear on your sales forms." rows={[
          { key: "terms", label: "Preferred invoice terms", kind: "select", value: "Net 30", options: ["Due on receipt", "Net 15", "Net 30", "Net 60"] },
          { key: "delivery", label: "Preferred delivery method", kind: "select", value: "None", options: ["None", "Print later", "Send later"], hint: "New invoices join the To print or To send list on the Invoices page" },
          { key: "shipping", label: "Shipping", kind: "toggle", value: false, hint: "Ship to, ship via and ship date on invoices. Shipping charges aren't added." },
          { key: "customFields", label: "Custom fields", kind: "link", value: "Manage fields", to: "/settings/custom-fields" },
          { key: "manualNumbers", label: "Custom transaction numbers", kind: "toggle", value: false, hint: "Type your own invoice number. Left blank, the next number in the sequence is used." },
          { key: "serviceDate", label: "Service date", kind: "toggle", value: true },
          { key: "showDiscount", label: "Discount", kind: "toggle", value: true, hint: "Offers a discount percentage under Edit totals on invoices and estimates" },
          { key: "deposit", label: "Deposit", kind: "toggle", value: false, hint: "Take money when you raise an invoice; it posts as a payment applied to the invoice" },
          { key: "invoiceTags", label: "Tags", kind: "toggle", value: false, hint: "Label invoices and filter the invoice list by label" },
        ]} />
        <SettingsSection id="sales-products" title="Products and services" description="Manage how products and services appear and are tracked on your sales forms." onSaved={(v) => setPriceRulesOn(v.priceRules === true)} rows={[
          { key: "column", label: "Show Product/Service column on sales forms", kind: "toggle", value: true, hint: "Off: lines take a description and post to the customer's sales account" },
          { key: "sku", label: "Show SKU column", kind: "toggle", value: false },
          { key: "priceRules", label: "Turn on price rules", kind: "toggle", value: false, hint: "Set the rules in the Price rules card once this is on" },
          { key: "quantity", label: "Track quantity and price/rate", kind: "toggle", value: true, hint: "Off: sales form lines show only an amount" },
          { key: "onHand", label: "Show inventory quantity on hand", kind: "toggle", value: true, hint: "Shows the ERP's latest stock count for stock items on sales forms. Stock itself is kept in the ERP." },
          { key: "valuation", label: "Inventory valuation method", kind: "link", value: "Open company setup", to: "/setup" },
          { key: "receiving", label: "Inventory receiving method", kind: "select", value: "Bills and expenses", options: ["Bills and expenses", "Item receipts"], soon: true, hint: "Stock is received in the ERP, which owns stock" },
          { key: "revenueRecognition", label: "Revenue recognition", kind: "toggle", value: false, hint: "Spread a line's revenue over months. It waits in Deferred income, which is created if your chart has none." },
        ]} />
        {showRules ? <PriceRules /> : null}
        <SettingsSection id="sales-payments" title="Invoice payments" description="Manage how your customers can pay and what appears on your invoices." rows={[
          { key: "instructions", label: "Payment instructions", kind: "longtext", value: "", empty: "No custom payment instructions added" },
        ]}>
          <div className="ee-settings-row">
            <div>
              <div className="ee-settings-row-label">Accept online payments</div>
              <div className="ee-settings-hint">Needs a payment provider, which isn't connected yet.</div>
            </div>
            <button type="button" className="btn ee-btn-outline-blue btn-sm" disabled>
              Activate
            </button>
          </div>
        </SettingsSection>
        <SettingsSection id="sales-progress" title="Progress invoicing" description="Manage options for creating and tracking progress invoices." rows={[
          { key: "partial", label: "Create multiple partial invoices from a single estimate", kind: "toggle", value: false, hint: "Bill a percentage of each estimate line from the estimate's Progress invoice action" },
          { key: "completed", label: "Show completely billed products and services on progress invoices", kind: "toggle", value: false, hint: "Off: the progress table on the invoice leaves out lines already billed in full" },
        ]} />
        <SettingsSection id="sales-messages" title="Messages" description="Manage the default email message sent with sales forms." rows={[
          { key: "email", label: "Default email message sent with sales forms", kind: "longtext", value: "" },
        ]} />
        <SettingsSection id="sales-feedback" title="Post-invoice / Feedback survey" description="After a customer pays an invoice in full, the server emails them once, and replies come to your business email." rows={[
          { key: "work", label: "Ask for a work request", kind: "toggle", value: false },
          { key: "review", label: "Ask for a review, feedback or testimonials", kind: "toggle", value: false },
          { key: "referral", label: "Ask for a referral", kind: "toggle", value: false },
          { key: "frequency", label: "Frequency", kind: "select", value: "90 days", options: ["30 days", "60 days", "90 days"], hint: "Each customer is asked at most once in this time" },
        ]} />
        <SettingsSection id="sales-reminders" title="Reminders and late fees" description="Sent and charged once a day by the server, only within a week of each due day. Reminders go by email to customers who have an address." rows={[
          { key: "enabled", label: "Email payment reminders automatically", kind: "toggle", value: false },
          { key: "days", label: "Days after the due date", kind: "text", value: "3, 10, 30", hint: "Use a minus for days before, such as -3" },
          { key: "message", label: "Reminder message", kind: "longtext", value: "", empty: "Standard wording" },
          { key: "lateFee", label: "Charge a late fee automatically", kind: "toggle", value: false, hint: "Raises one invoice without VAT per overdue invoice; check with your accountant first" },
          { key: "lateFeeType", label: "Fee is a", kind: "select", value: "Percent of balance", options: ["Percent of balance", "Fixed amount"] },
          { key: "lateFeeValue", label: "Percent or amount", kind: "text", value: "" },
          { key: "lateFeeGrace", label: "Days overdue before charging", kind: "text", value: "30" },
        ]} />
        <SettingsSection id="sales-delivery" title="Online delivery" description="Manage email options for all sales forms." rows={[
          { key: "emailFormat", label: "Email options for all sales forms", kind: "select", value: "PDF attachment", options: ["PDF attachment", "Link and PDF", "Link only"], hint: "A link opens that one invoice's PDF without signing in" },
        ]} />
        <SettingsSection id="sales-ai" title="Daily digest" description="A summary email of your sales activity." rows={[
          { key: "dailyDigest", label: "Daily email digest", kind: "toggle", value: false, hint: "Yesterday's invoices and payments, and what is overdue, sent each morning to your business email" },
        ]} />
        <SettingsSection id="sales-statements" title="Statements" description="Manage statement layout and presentation options." rows={[
          { key: "ageing", label: "Show ageing table at bottom of statement", kind: "toggle", value: true, hint: "Printed and emailed statements end with what is owed by age" },
        ]} />
      </div>
    </SettingsLayout>
  );
}
