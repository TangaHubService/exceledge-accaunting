import type { AccountingCapability } from "@exceledge/accounting-domain-web";
import { type ReactNode, useCallback, useState } from "react";
import { FeedbackProvider } from "./components/feedback";
import { Shell } from "./components/Shell";
import { NotFound } from "./components/NotFound";
import { erpLinks } from "./lib/config";
import { EmptyState } from "./components/ui";
import { CompanyProvider } from "./lib/company";
import { match, navigate, Redirect, useLocation } from "./lib/router";
import { ServerStoreSync } from "./components/ServerStoreSync";
import { clearServerCache } from "./lib/server-store";
import { clearToken, readInitialToken, SessionProvider, storeToken, useSession } from "./lib/session";
import { Accounts } from "./pages/Accounts";
import { AgeingReportPage } from "./pages/Ageing";
import { Approvals } from "./pages/Approvals";
import { Assurance } from "./pages/Assurance";
import { AuditLog } from "./pages/AuditLog";
import { BankAccount } from "./pages/BankAccount";
import { Banking } from "./pages/Banking";
import { BankReconciliationDetail, BankReconciliations } from "./pages/BankReconciliations";
import { BankTransactions } from "./pages/BankTransactions";
import { BillPaymentsPage, BillsPage, CustomerCreditsPage, EstimatesPage, GoodsReceivedPage, ImportStatementPage, MatchTransactionsPage, PaymentsReceivedPage, PurchaseOrdersPage, SalesReceiptsPage, StockAdjustmentsPage, SupplierCreditsPage, UnbilledPage } from "./pages/DocumentLists";
import { Controls, Currencies, PeriodClose, Platform, Statements } from "./pages/Books";
import { Budgets } from "./pages/Budgets";
import { CashPosition } from "./pages/CashPosition";
import { CustomerDetail } from "./pages/CustomerDetail";
import { Customers } from "./pages/Customers";
import { ImportCustomers } from "./pages/ImportCustomers";
import { Employees } from "./pages/Employees";
import { Dimensions } from "./pages/Dimensions";
import { BankingRules } from "./pages/BankingRules";
import { ProductsServices } from "./pages/ProductsServices";
import { RecurringTxnTypes } from "./pages/RecurringTxnTypes";
import { AttachmentsWorkspace } from "./pages/AttachmentsWorkspace";
import { SingleTimeActivity } from "./components/team/SingleTimeActivity";
import { WeeklyTimesheet } from "./components/team/WeeklyTimesheet";
import { Emails } from "./pages/Emails";
import { Exceptions } from "./pages/Exceptions";
import { ExpenseCategories } from "./pages/ExpenseCategories";
import { Expenses } from "./pages/Expenses";
import { ExpensesList } from "./pages/ExpensesList";
import { ExpensesRecurring } from "./pages/ExpensesRecurring";
import { ExpensesReport } from "./pages/ExpensesReport";
import { FaAssetDetail } from "./pages/FaAssetDetail";
import { FaCategories } from "./pages/FaCategories";
import { FaDepreciation } from "./pages/FaDepreciation";
import { FaRegister } from "./pages/FaRegister";
import { FixedAssets } from "./pages/FixedAssets";
import { Inventory } from "./pages/Inventory";
import { InventoryMovements } from "./pages/InventoryMovements";
import { InventoryReconciliation } from "./pages/InventoryReconciliation";
import { CostOfSalesReport, InventoryValuationReport, SlowMovingReport } from "./pages/InventoryReports";
import { ImportSuppliers } from "./pages/ImportSuppliers";
import { ImportItems } from "./pages/ImportItems";
import { Invoices } from "./pages/Invoices";
import { JournalNew } from "./pages/JournalNew";
import { Journals } from "./pages/Journals";
import { JournalImport, RecurringJournals } from "./pages/JournalTools";
import { Ledger } from "./pages/Ledger";
import { Notifications } from "./pages/Notifications";
import { Overview } from "./pages/Overview";
import { PurchasesBySupplierReport } from "./pages/PurchasesBySupplier";
import { Branches } from "./pages/Branches";
import { ScheduledReports } from "./pages/ScheduledReports";
import { Setup } from "./pages/Setup";
import { SupplierDetail } from "./pages/SupplierDetail";
import { Suppliers } from "./pages/Suppliers";
import { Tax } from "./pages/Tax";
import { TaxFilings } from "./pages/TaxFilings";
import { TaxFiscal } from "./pages/TaxFiscal";
import { TaxLedgerPage } from "./pages/TaxLedger";
import { TaxPayments } from "./pages/TaxPayments";
import { TaxReconciliationPage } from "./pages/TaxReconciliation";
import { TaxSettingsPage } from "./pages/TaxSettings";
import { TaxVat } from "./pages/TaxVat";
import { TrialBalance } from "./pages/TrialBalance";
import { WithholdingTaxReport } from "./pages/WithholdingTax";
import { ImportChartOfAccounts } from "./pages/ImportChartOfAccounts";
import { Backups } from "./pages/Backups";
import { ImportOpenBills, ImportOpenInvoices } from "./pages/ImportOpenItems";
import { ReceiptInbox } from "./pages/ReceiptInbox";
import { Schedules } from "./pages/Schedules";
import { WorkflowRules } from "./pages/WorkflowRules";
import { CustomFields } from "./pages/settings/CustomFields";
import { FormStyles } from "./pages/settings/FormStyles";
import { ImportData } from "./pages/ImportData";
import { ImportRecords } from "./pages/ImportRecords";
import { MoveFromQuickBooks } from "./pages/MoveFromQuickBooks";
import { ExportData } from "./pages/ExportData";
import { SignIn } from "./SignIn";
import { SignUp, type Unfinished } from "./SignUp";
import { AcceptInvite } from "./AcceptInvite";
import { ProjectForm } from "./pages/projects/ProjectForm";
import { ProjectDetail, ProjectsPage } from "./pages/projects/Projects";
import { ProposalStart, StatementForm } from "./pages/txn/CustomerExtras";
import { CustomerLineForm, ReceivePaymentForm } from "./pages/txn/CustomerTxnForms";
import { BankDepositForm, InventoryAdjustmentForm, JournalEntryForm, PayDownCreditCardForm, TransferForm } from "./pages/txn/OtherTxnForms";
import { SalesDocForm } from "./pages/txn/SalesDocForm";
import { CategoryTxnForm, ItemReceiptForm, PayBillsForm } from "./pages/txn/SupplierTxnForms";
import { AddUser } from "./pages/AddUser";
import { InviteFirm } from "./pages/InviteFirm";
import { ManageUsers } from "./pages/ManageUsers";
import { RoleEditor } from "./pages/RoleEditor";
import { PracticeCompany } from "./pages/settings/PracticeCompany";
import { AiSettings } from "./pages/settings/AiSettings";
import { OnlinePaymentsSettings } from "./pages/settings/OnlinePaymentsSettings";
import { OnlinePayments } from "./pages/OnlinePayments";
import { Assistant } from "./pages/Assistant";
import { PayInvoice } from "./PayInvoice";
import { AdvancedSettings } from "./pages/settings/AdvancedSettings";
import { CompanySettings } from "./pages/settings/CompanySettings";
import { ExpensesSettings } from "./pages/settings/ExpensesSettings";
import { CashFlowOverview, CashFlowPlanner } from "./pages/reports/CashFlow";
import { Forecasts, ForecastEditor, ForecastSetup } from "./pages/reports/Forecasts";
import { KpiScorecard } from "./pages/reports/KpiScorecard";
import { PerformanceCentre } from "./pages/reports/PerformanceCentre";
import { DashboardDetail, Dashboards, ManagementPreview, Spreadsheets } from "./pages/reports/ReportInsights";
import { CustomReports, FavouriteReports, ManagementReports, StandardReports } from "./pages/reports/ReportLists";
import { ReportViewer } from "./pages/reports/ReportViewer";
import { ReportsSettings } from "./pages/settings/ReportsSettings";
import { SalesSettings } from "./pages/settings/SalesSettings";
import { TimeSettings } from "./pages/settings/TimeSettings";
import { TimeActivities } from "./pages/TimeActivities";
import { UsageSettings } from "./pages/settings/UsageSettings";

type Route = { pattern: string; needs: AccountingCapability; render: (params: Record<string, string>) => ReactNode };

const ROUTES: Route[] = [
  { pattern: "/", needs: "setup:view", render: () => <Overview /> },
  // Create menu: full-page transaction forms.
  { pattern: "/sales/invoice/new", needs: "ar:view", render: () => <SalesDocForm key="invoice" kind="invoice" /> },
  { pattern: "/sales/receive-payment/new", needs: "ar:view", render: () => <ReceivePaymentForm /> },
  { pattern: "/sales/statement/new", needs: "ar:view", render: () => <StatementForm /> },
  { pattern: "/sales/estimate/new", needs: "ar:view", render: () => <SalesDocForm key="estimate" kind="estimate" /> },
  { pattern: "/sales/sales-order/new", needs: "ar:view", render: () => <SalesDocForm key="sales-order" kind="sales-order" /> },
  { pattern: "/sales/proposal", needs: "ar:view", render: () => <ProposalStart /> },
  { pattern: "/sales/proposal/new", needs: "ar:view", render: () => <SalesDocForm key="proposal" kind="proposal" /> },
  { pattern: "/sales/credit-note/new", needs: "ar:view", render: () => <CustomerLineForm key="credit-note" kind="credit-note" /> },
  { pattern: "/sales/sales-receipt/new", needs: "ar:view", render: () => <CustomerLineForm key="sales-receipt" kind="sales-receipt" /> },
  { pattern: "/sales/refund-receipt/new", needs: "ar:view", render: () => <CustomerLineForm key="refund-receipt" kind="refund-receipt" /> },
  { pattern: "/sales/delayed-credit/new", needs: "ar:view", render: () => <CustomerLineForm key="delayed-credit" kind="delayed-credit" /> },
  { pattern: "/sales/delayed-charge/new", needs: "ar:view", render: () => <CustomerLineForm key="delayed-charge" kind="delayed-charge" /> },
  { pattern: "/expenses/bill/new", needs: "ap:view", render: () => <CategoryTxnForm key="bill" kind="bill" /> },
  { pattern: "/expenses/cheque/new", needs: "bank:view", render: () => <CategoryTxnForm key="cheque" kind="cheque" /> },
  { pattern: "/expenses/pay-bills", needs: "ap:view", render: () => <PayBillsForm /> },
  { pattern: "/expenses/purchase-order/new", needs: "ap:view", render: () => <CategoryTxnForm key="purchase-order" kind="purchase-order" /> },
  { pattern: "/expenses/item-receipt/new", needs: "ap:view", render: () => <ItemReceiptForm /> },
  { pattern: "/expenses/supplier-credit/new", needs: "ap:view", render: () => <CategoryTxnForm key="supplier-credit" kind="supplier-credit" /> },
  { pattern: "/expenses/credit-card-credit/new", needs: "bank:view", render: () => <CategoryTxnForm key="credit-card-credit" kind="credit-card-credit" /> },
  { pattern: "/banking/deposit/new", needs: "bank:view", render: () => <BankDepositForm /> },
  { pattern: "/banking/transfer/new", needs: "bank:view", render: () => <TransferForm /> },
  { pattern: "/banking/pay-down-credit-card/new", needs: "bank:view", render: () => <PayDownCreditCardForm /> },
  { pattern: "/accounting/journal-entry/new", needs: "journal:create", render: () => <JournalEntryForm /> },
  { pattern: "/inventory/adjustment/new", needs: "inventory:view", render: () => <InventoryAdjustmentForm /> },
  { pattern: "/projects", needs: "project:view", render: () => <ProjectsPage /> },
  { pattern: "/projects/new", needs: "project:view", render: () => <ProjectForm key="new" /> },
  { pattern: "/projects/unbilled", needs: "ar:view", render: () => <UnbilledPage /> },
  { pattern: "/projects/:id", needs: "project:view", render: (p) => <ProjectDetail key={p.id} id={p.id} /> },
  { pattern: "/projects/:id/edit", needs: "project:view", render: (p) => <ProjectForm key={p.id} id={p.id} /> },
  { pattern: "/workflows", needs: "platform:manage", render: () => <WorkflowRules /> },
  { pattern: "/settings/company", needs: "setup:view", render: () => <CompanySettings /> },
  { pattern: "/settings/usage", needs: "setup:view", render: () => <UsageSettings /> },
  { pattern: "/settings/reports", needs: "setup:view", render: () => <ReportsSettings /> },
  { pattern: "/settings/sales", needs: "setup:view", render: () => <SalesSettings /> },
  { pattern: "/settings/expenses", needs: "setup:view", render: () => <ExpensesSettings /> },
  { pattern: "/settings/online-payments", needs: "ar:view", render: () => <OnlinePaymentsSettings /> },
  { pattern: "/settings/practice", needs: "setup:view", render: () => <PracticeCompany /> },
  { pattern: "/settings/ai", needs: "setup:view", render: () => <AiSettings /> },
  { pattern: "/sales/online-payments", needs: "ar:view", render: () => <OnlinePayments /> },
  { pattern: "/assistant", needs: "report:view", render: () => <Assistant /> },
  { pattern: "/settings/time", needs: "setup:view", render: () => <TimeSettings /> },
  { pattern: "/settings/advanced", needs: "setup:view", render: () => <AdvancedSettings /> },
  { pattern: "/settings/custom-fields", needs: "setup:view", render: () => <CustomFields /> },
  { pattern: "/settings/inbox", needs: "platform:view", render: () => <Redirect to="/platform" /> },
  { pattern: "/settings/wallet", needs: "platform:view", render: () => <Redirect to="/platform" /> },
  { pattern: "/settings/forms", needs: "setup:view", render: () => <Redirect to="/settings/form-styles" /> },
  { pattern: "/settings/form-styles/edit", needs: "setup:view", render: () => <FormStyles /> },
  { pattern: "/settings/form-styles", needs: "setup:view", render: () => <FormStyles /> },
  { pattern: "/settings", needs: "setup:view", render: () => <Redirect to="/settings/company" /> },
  { pattern: "/users/new", needs: "setup:view", render: () => <AddUser /> },
  { pattern: "/users/accounting-firms/invite", needs: "setup:view", render: () => <InviteFirm /> },
  { pattern: "/users/accounting-firms", needs: "setup:view", render: () => <ManageUsers /> },
  { pattern: "/users/roles/new", needs: "setup:view", render: () => <RoleEditor key="new" /> },
  { pattern: "/users/roles/:id", needs: "setup:view", render: (p) => <RoleEditor key={p.id} id={p.id} /> },
  { pattern: "/users/roles", needs: "setup:view", render: () => <ManageUsers /> },
  { pattern: "/users", needs: "setup:view", render: () => <ManageUsers /> },
  { pattern: "/customers", needs: "ar:view", render: () => <Customers /> },
  { pattern: "/customers/import", needs: "ar:manage", render: () => <ImportCustomers /> },
  { pattern: "/customers/:id", needs: "ar:view", render: (p) => <CustomerDetail id={p.id} /> },
  { pattern: "/employees", needs: "setup:view", render: () => <Employees /> },
  { pattern: "/time", needs: "team:view", render: () => <TimeActivities /> },
  { pattern: "/time/single", needs: "team:view", render: () => <SingleTimeActivity /> },
  { pattern: "/time/weekly", needs: "team:view", render: () => <WeeklyTimesheet /> },
  { pattern: "/invoices", needs: "ar:view", render: () => <Invoices /> },
  { pattern: "/suppliers/import", needs: "ap:manage", render: () => <ImportSuppliers /> },
  { pattern: "/suppliers", needs: "ap:view", render: () => <Suppliers /> },
  { pattern: "/suppliers/:id", needs: "ap:view", render: (p) => <SupplierDetail id={p.id} /> },
  { pattern: "/bills", needs: "ap:view", render: () => <BillsPage /> },
  { pattern: "/supplier-payments", needs: "ap:view", render: () => <BillPaymentsPage /> },
  { pattern: "/sales/estimates", needs: "ar:view", render: () => <EstimatesPage /> },
  { pattern: "/sales/receipts", needs: "ar:view", render: () => <SalesReceiptsPage /> },
  { pattern: "/sales/payments", needs: "ar:view", render: () => <PaymentsReceivedPage /> },
  { pattern: "/sales/credits", needs: "ar:view", render: () => <CustomerCreditsPage /> },
  { pattern: "/sales/recurring", needs: "ar:view", render: () => <RecurringTxnTypes key="sales" sales /> },
  { pattern: "/purchases/orders", needs: "ap:view", render: () => <PurchaseOrdersPage /> },
  { pattern: "/purchases/received", needs: "ap:view", render: () => <GoodsReceivedPage /> },
  { pattern: "/purchases/credits", needs: "ap:view", render: () => <SupplierCreditsPage /> },
  { pattern: "/inventory/adjustments", needs: "inventory:view", render: () => <StockAdjustmentsPage /> },
  { pattern: "/products-services/low-stock", needs: "inventory:view", render: () => <ProductsServices key="low" lowStock /> },
  { pattern: "/banking/import", needs: "bank:manage", render: () => <ImportStatementPage /> },
  { pattern: "/banking/match", needs: "bank:view", render: () => <MatchTransactionsPage /> },
  { pattern: "/banking/deposits", needs: "bank:view", render: () => <BankTransactions key="deposits" deposits /> },
  { pattern: "/reports/favourites", needs: "report:view", render: () => <FavouriteReports /> },
  { pattern: "/inventory", needs: "inventory:view", render: () => <Inventory /> },
  { pattern: "/inventory/movements", needs: "inventory:view", render: () => <InventoryMovements /> },
  { pattern: "/inventory/reconciliation", needs: "inventory:view", render: () => <InventoryReconciliation /> },
  { pattern: "/lists", needs: "inventory:view", render: () => <Redirect to="/products-services" /> },
  { pattern: "/products-services/import", needs: "inventory:manage", render: () => <ImportItems /> },
  { pattern: "/products-services", needs: "inventory:view", render: () => <ProductsServices /> },
  { pattern: "/banking", needs: "bank:view", render: () => <Banking /> },
  { pattern: "/banking/accounts/:id", needs: "bank:view", render: (p) => <BankAccount key={p.id} id={p.id} /> },
  { pattern: "/banking/transactions", needs: "bank:view", render: () => <BankTransactions /> },
  { pattern: "/banking/integration-transactions", needs: "bank:view", render: () => <Redirect to="/banking/transactions" /> },
  { pattern: "/banking/rules", needs: "bank:view", render: () => <BankingRules /> },
  { pattern: "/banking/recurring-transaction-types", needs: "bank:view", render: () => <Redirect to="/accounting/recurring-transactions" /> },
  { pattern: "/attachments", needs: "bank:view", render: () => <AttachmentsWorkspace /> },
  { pattern: "/banking/reconciliation", needs: "bank:view", render: () => <BankReconciliations /> },
  { pattern: "/banking/reconciliation/:id", needs: "bank:view", render: (p) => <BankReconciliationDetail key={p.id} id={p.id} /> },
  { pattern: "/tax", needs: "tax:view", render: () => <Tax /> },
  { pattern: "/tax/vat", needs: "tax:view", render: () => <TaxVat /> },
  { pattern: "/tax/ledger", needs: "tax:view", render: () => <TaxLedgerPage /> },
  { pattern: "/tax/payments", needs: "tax:view", render: () => <TaxPayments /> },
  { pattern: "/tax/filings", needs: "tax:view", render: () => <TaxFilings /> },
  { pattern: "/tax/settings", needs: "tax:view", render: () => <TaxSettingsPage /> },
  { pattern: "/tax/reconciliation", needs: "tax:view", render: () => <TaxReconciliationPage /> },
  { pattern: "/tax/fiscal", needs: "tax:view", render: () => <TaxFiscal /> },
  { pattern: "/expenses", needs: "expense:view", render: () => <Expenses /> },
  { pattern: "/expenses/list", needs: "expense:view", render: () => <ExpensesList /> },
  { pattern: "/expenses/recurring", needs: "expense:view", render: () => <ExpensesRecurring /> },
  { pattern: "/expenses/receipts", needs: "expense:view", render: () => <ReceiptInbox /> },
  { pattern: "/expenses/categories", needs: "expense:view", render: () => <ExpenseCategories /> },
  { pattern: "/expenses/report", needs: "expense:view", render: () => <ExpensesReport /> },
  { pattern: "/fixed-assets", needs: "fa:view", render: () => <FixedAssets /> },
  { pattern: "/fixed-assets/register", needs: "fa:view", render: () => <FaRegister /> },
  { pattern: "/fixed-assets/depreciation", needs: "fa:view", render: () => <FaDepreciation /> },
  { pattern: "/fixed-assets/categories", needs: "fa:view", render: () => <FaCategories /> },
  { pattern: "/fixed-assets/assets/:id", needs: "fa:view", render: (p) => <FaAssetDetail key={p.id} id={p.id} /> },
  { pattern: "/journals", needs: "journal:view", render: () => <Journals /> },
  { pattern: "/journals/new", needs: "journal:create", render: () => <JournalNew /> },
  { pattern: "/journals/:id/edit", needs: "journal:create", render: (p) => <JournalNew key={p.id} id={p.id} /> },
  { pattern: "/accounting/revenue-recognition", needs: "journal:view", render: () => <Schedules key="income" view="income" /> },
  { pattern: "/approvals", needs: "journal:view", render: () => <Approvals /> },
  { pattern: "/notifications", needs: "setup:view", render: () => <Notifications /> },
  { pattern: "/ledger", needs: "gl:view", render: () => <Ledger /> },
  { pattern: "/accounting/chart-of-accounts", needs: "coa:view", render: () => <Accounts /> },
  { pattern: "/accounts", needs: "coa:view", render: () => <Redirect to="/accounting/chart-of-accounts" /> },
  { pattern: "/accounting/recurring-transactions", needs: "journal:view", render: () => <RecurringTxnTypes /> },
  { pattern: "/recurring-journals", needs: "journal:view", render: () => <Redirect to="/accounting/recurring-transactions" /> },
  { pattern: "/accounting/prepaid-expenses", needs: "journal:view", render: () => <Schedules key="expenses" view="expenses" /> },
  { pattern: "/accounting/my-accountant", needs: "setup:view", render: () => <Redirect to="/setup" /> },
  { pattern: "/journal-import", needs: "journal:create", render: () => <JournalImport /> },
  { pattern: "/reports", needs: "report:view", render: () => <Redirect to="/reports/standard" /> },
  { pattern: "/reports/standard", needs: "report:view", render: () => <StandardReports /> },
  { pattern: "/reports/custom", needs: "report:view", render: () => <CustomReports /> },
  { pattern: "/reports/management", needs: "report:view", render: () => <ManagementReports /> },
  { pattern: "/reports/management/:id", needs: "report:view", render: (p) => <ManagementPreview key={p.id} id={p.id} /> },
  { pattern: "/reports/scheduled", needs: "report:view", render: () => <ScheduledReports /> },
  { pattern: "/reports/kpis", needs: "report:view", render: () => <KpiScorecard /> },
  { pattern: "/reports/dashboards", needs: "report:view", render: () => <Dashboards /> },
  { pattern: "/reports/dashboards/:id", needs: "report:view", render: (p) => <DashboardDetail key={p.id} id={p.id} /> },
  { pattern: "/reports/spreadsheet-sync", needs: "report:view", render: () => <Spreadsheets /> },
  { pattern: "/reports/performance", needs: "report:view", render: () => <PerformanceCentre /> },
  { pattern: "/reports/cash-flow", needs: "report:view", render: () => <CashFlowOverview /> },
  { pattern: "/reports/cash-flow-planner", needs: "report:view", render: () => <CashFlowPlanner /> },
  { pattern: "/reports/forecasts", needs: "report:view", render: () => <Forecasts /> },
  { pattern: "/reports/forecasts/new", needs: "report:view", render: () => <ForecastSetup /> },
  { pattern: "/reports/forecasts/:id", needs: "report:view", render: (p) => <ForecastEditor key={p.id} id={p.id} /> },
  { pattern: "/reports/view/:slug", needs: "report:view", render: (p) => <ReportViewer key={p.slug} slug={p.slug} /> },
  { pattern: "/reports/trial-balance", needs: "report:view", render: () => <TrialBalance /> },
  { pattern: "/dimensions", needs: "report:view", render: () => <Dimensions /> },
  { pattern: "/reports/statements", needs: "report:view", render: () => <Statements /> },
  { pattern: "/close", needs: "close:view", render: () => <PeriodClose /> },
  { pattern: "/budgets", needs: "budget:view", render: () => <Budgets /> },
  { pattern: "/currencies", needs: "report:view", render: () => <Currencies /> },
  { pattern: "/controls", needs: "control:view", render: () => <Controls /> },
  { pattern: "/platform", needs: "platform:view", render: () => <Platform /> },
  { pattern: "/assurance", needs: "platform:view", render: () => <Assurance /> },
  { pattern: "/reports/ageing", needs: "ar:view", render: () => <AgeingReportPage kind="ar" /> },
  { pattern: "/reports/payables-ageing", needs: "ap:view", render: () => <AgeingReportPage kind="ap" /> },
  { pattern: "/reports/withholding-tax", needs: "ap:view", render: () => <WithholdingTaxReport /> },
  { pattern: "/reports/purchases-by-supplier", needs: "ap:view", render: () => <PurchasesBySupplierReport /> },
  { pattern: "/reports/inventory-valuation", needs: "inventory:view", render: () => <InventoryValuationReport /> },
  { pattern: "/reports/cost-of-sales", needs: "inventory:view", render: () => <CostOfSalesReport /> },
  { pattern: "/reports/slow-moving", needs: "inventory:view", render: () => <SlowMovingReport /> },
  { pattern: "/reports/cash-position", needs: "bank:view", render: () => <CashPosition /> },
  { pattern: "/setup", needs: "setup:view", render: () => <Setup /> },
  { pattern: "/branches", needs: "setup:view", render: () => <Branches /> },
  { pattern: "/exceptions", needs: "exceptions:view", render: () => <Exceptions /> },
  { pattern: "/emails", needs: "ar:view", render: () => <Emails /> },
  { pattern: "/audit", needs: "audit:view", render: () => <AuditLog /> },
  { pattern: "/import-data/open-invoices", needs: "setup:prepare", render: () => <ImportOpenInvoices key="invoices" /> },
  { pattern: "/import-data/open-bills", needs: "setup:prepare", render: () => <ImportOpenBills key="bills" /> },
  { pattern: "/import-data", needs: "setup:view", render: () => <ImportData /> },
  { pattern: "/import-data/chart-of-accounts", needs: "coa:import", render: () => <ImportChartOfAccounts /> },
  { pattern: "/import-data/quickbooks", needs: "setup:view", render: () => <MoveFromQuickBooks /> },
  { pattern: "/import-data/:type", needs: "setup:view", render: (p) => <ImportRecords key={p.type} type={p.type} /> },
  { pattern: "/export-data", needs: "setup:view", render: () => <ExportData /> },
  { pattern: "/backup-restore", needs: "platform:manage", render: () => <Backups /> },
];

export function App() {
  const [token, setToken] = useState(readInitialToken);
  const [notice, setNotice] = useState("");
  const { path } = useLocation();
  /** Held in memory only: finishing sign-up has to sign in again. */
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null);

  const signOut = useCallback((reason?: "expired") => {
    clearToken();
    clearServerCache();
    setToken("");
    setNotice(reason === "expired" ? "Your session ended. Sign in again to continue." : "");
  }, []);

  function signIn(next: string, remember = true, refreshToken?: string) {
    storeToken(next, remember, refreshToken);
    setNotice("");
    setToken(next);
  }

  if (path.startsWith("/pay/")) return <PayInvoice key={path} token={path.slice(5)} />;
  // Invitation links work whether or not someone is signed in on this browser (QuickBooks model).
  if (window.location.pathname === "/accept-invite") return <AcceptInvite onSignedIn={signIn} />;
  if (!token && (path === "/sign-up" || unfinished))
    return <SignUp start={unfinished ?? undefined} onSignedIn={(...args) => { setUnfinished(null); signIn(...args); }} onCancel={() => { setUnfinished(null); navigate("/"); }} />;
  if (!token) return <SignIn onSignedIn={signIn} notice={notice} onUnfinished={setUnfinished} />;

  return (
    <SessionProvider token={token} onSignOut={signOut} onTokenRefreshed={setToken}>
      <FeedbackProvider>
        <ServerStoreSync />
        <Gate />
      </FeedbackProvider>
    </SessionProvider>
  );
}

function Gate() {
  const { can, signOut } = useSession();
  if (!can("setup:view") && !can("ar:view") && !can("ap:view") && !can("inventory:view") && !can("bank:view") && !can("tax:view") && !can("expense:view") && !can("fa:view") && !can("journal:view") && !can("report:view")) {
    return (
      <div className="center-screen">
        <div className="panel" style={{ maxWidth: 440 }}>
          <EmptyState
            title="Accounting isn't available for your role"
            body="Your Excel Edge role doesn't include access to the accounting books. Ask an administrator or accountant if you need access."
            action={
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                <a className="btn btn-primary" href={erpLinks.home}>
                  Back to Excel Edge
                </a>
                <button type="button" className="btn" onClick={signOut}>
                  Sign out
                </button>
              </div>
            }
          />
        </div>
      </div>
    );
  }
  return (
    <CompanyProvider>
      <RoutedShell />
    </CompanyProvider>
  );
}

function RoutedShell() {
  return (
    <Shell>
      <Routes />
    </Shell>
  );
}

function Routes() {
  const { path } = useLocation();
  const { can } = useSession();
  for (const route of ROUTES) {
    const params = match(route.pattern, path);
    if (!params) continue;
    if (!can(route.needs)) {
      return (
        <div className="panel">
          <EmptyState title="You don't have access to this page" body="Your role doesn't include this part of Accounting." />
        </div>
      );
    }
    return <>{route.render(params)}</>;
  }
  return <NotFound />;
}
