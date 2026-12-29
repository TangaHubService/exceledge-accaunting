# Sidebar map (phase 1B)

Approved on 29 December 2026, with stock adjustments and goods received kept in the menu.

**State:** *Ready* = the page exists. *View* = an existing page opened on the right filter or tab. *New list* = the forms and data exist but no page lists them, so one is built in 1B. *Hidden* = not in the menu until its phase is done.

**Permission** is the one the page needs to be seen. The server checks it as well.

## Layout

Changed on 29 December 2026: the first sidebar and the new one were combined.

1. **Create**: every new document in one panel. On phones and tablets it is in the top bar.
2. **Bookmarks**: a person's own pages, added with "Bookmark this page".
3. **Home**, **Tasks and approvals**, **Reports**.
4. **All apps**: every group and page in one panel.
5. **Pinned**: the groups a person keeps in the sidebar. All are pinned to start with.
6. **Settings**, **Customise** (pin, unpin, reorder) and icons only.

Resting on a closed group shows its pages beside the menu; clicking opens it in place. The group of the open page always shows. Bookmarks and pins are saved on the server for each person in each company (`/api/v1/workspace/records/menu`).

## Menu

| Group | Entry | Opens | State | Permission | Also holds, as tabs or actions |
|---|---|---|---|---|---|
| Home | Dashboard | `/` | Ready | `setup:view` | Setup checklist for new companies |
| | Tasks and approvals (count) | `/approvals` | Ready | `journal:view` | `/notifications`, failed postings `/exceptions` |
| Sales | Invoices | `/invoices` | Ready | `ar:view` | `/sales/invoice/new` |
| | Estimates | `/sales/estimates` | New list | `ar:view` | `/sales/estimate/new`, sales orders `/sales/sales-order/new`, proposals `/sales/proposal`, `/sales/proposal/new` |
| | Sales receipts | `/sales/receipts` | New list | `ar:view` | `/sales/sales-receipt/new` |
| | Payments received | `/sales/payments` | New list | `ar:view` | `/sales/receive-payment/new` |
| | Credit notes and refunds | `/sales/credits` | New list | `ar:view` | `/sales/credit-note/new`, `/sales/refund-receipt/new` |
| | Recurring invoices | `/sales/recurring` | View | `ar:view` | Same list as Recurring entries, sales types only |
| | Customers | `/customers` | Ready | `ar:view` | `/customers/:id`, `/customers/import`, statements `/sales/statement/new`, who owes me `/reports/ageing` |
| Purchases | Bills | `/bills` | Ready | `ap:view` | `/expenses/bill/new`. Lists unpaid bills only today; 1B adds All and Paid |
| | Expenses | `/expenses` | Ready | `expense:view` | `/expenses/list`, `/expenses/recurring`, `/expenses/categories`, `/expenses/report`, `/expenses/cheque/new` |
| | Receipt inbox (count) | `/expenses/receipts` | Ready | `expense:view` | All files `/attachments` |
| | Purchase orders | `/purchases/orders` | New list | `ap:view` | `/expenses/purchase-order/new`, goods received `/expenses/item-receipt/new`. Hidden when purchase orders are off in Expenses settings |
| | Bill payments | `/supplier-payments` | Ready | `ap:view` | `/expenses/pay-bills` |
| | Supplier credits | `/purchases/credits` | New list | `ap:view` | `/expenses/supplier-credit/new` |
| | Suppliers | `/suppliers` | Ready | `ap:view` | `/suppliers/:id`, `/suppliers/import`, who I owe `/reports/payables-ageing` |
| Banking | Accounts | `/banking` | Ready | `bank:view` | `/banking/accounts/:id`, all movements `/banking/transactions`, `/reports/cash-position`, `/banking/transfer/new`, `/banking/pay-down-credit-card/new`, `/expenses/credit-card-credit/new` |
| | Import statement | `/banking/import` | View | `bank:manage` | Choose the account, then the import that is inside each account today |
| | Match transactions (count) | `/banking/match` | View | `bank:view` | Lines to match, across accounts |
| | Bank rules | `/banking/rules` | Ready | `bank:view` | |
| | Deposits | `/banking/deposits` | View | `bank:view` | `/banking/deposit/new` |
| | Reconcile | `/banking/reconciliation` | Ready | `bank:view` | `/banking/reconciliation/:id` |
| Products and stock | Products and services | `/products-services` | Ready | `inventory:view` | `/products-services/import` |
| | Bundles | | Hidden, phase 3 | | |
| | Stock adjustments | `/inventory/adjustments` | New list | `inventory:view` | `/inventory/adjustment/new` |
| | Stock value | `/inventory` | Ready | `inventory:view` | `/inventory/movements`, `/inventory/reconciliation`, `/reports/inventory-valuation`, `/reports/cost-of-sales`, `/reports/slow-moving` |
| | Low stock | `/products-services/low-stock` | View | `inventory:view` | |
| Projects and time | Projects | `/projects` | Ready | `project:view` | `/projects/new`, `/projects/:id`, `/projects/:id/edit` |
| | Time entries | `/time` | Ready | `team:view` | `/time/single`, `/time/weekly`, people `/employees` |
| | Unbilled time and costs | `/projects/unbilled` | New list | `ar:view` | `/sales/delayed-charge/new`, `/sales/delayed-credit/new` |
| Accounting | Chart of accounts | `/accounting/chart-of-accounts` | Ready | `coa:view` | General ledger `/ledger` |
| | Journals | `/journals` | Ready | `journal:view` | `/accounting/journal-entry/new`, `/journals/new`, `/journals/:id/edit`, `/journal-import` |
| | Recurring entries | `/accounting/recurring-transactions` | Ready | `journal:view` | Income spread over months `/accounting/revenue-recognition`, prepaid costs `/accounting/prepaid-expenses` |
| | Fixed assets | `/fixed-assets` | Ready | `fa:view` | `/fixed-assets/register`, `/fixed-assets/depreciation`, `/fixed-assets/categories`, `/fixed-assets/assets/:id` |
| | Budgets | `/budgets` | Ready | `budget:view` | `/reports/forecasts`, `/reports/forecasts/new`, `/reports/forecasts/:id` |
| | Period close | `/close` | Ready | `close:view` | Financial years, with a warning when next year is missing |
| Taxes | VAT return | `/tax/vat` | Ready | `tax:view` | `/tax`, `/tax/ledger`, `/tax/payments`, `/tax/filings`, `/tax/reconciliation`, RRA receipts from the ERP `/tax/fiscal`, `/tax/settings` |
| | Withholding tax | `/reports/withholding-tax` | Ready | `ap:view` | |
| Reports | All reports | `/reports/standard` | Ready | `report:view` | `/reports/statements`, `/reports/trial-balance`, `/reports/view/:slug`, `/reports/purchases-by-supplier`, `/reports/cash-flow`, `/reports/cash-flow-planner`, `/reports/kpis`, `/reports/dashboards`, `/reports/dashboards/:id`, `/reports/performance`, `/reports/spreadsheet-sync`, `/dimensions` |
| | Favourites | `/reports/favourites` | View | `report:view` | |
| | Custom reports | `/reports/custom` | Ready | `report:view` | `/reports/management`, `/reports/management/:id` |
| | Scheduled reports | | Hidden, phase 5 | | |
| Settings | Company | `/settings/company` | Ready | `setup:view` | `/setup`, `/branches`, `/currencies`, `/settings/usage` |
| | Users and roles | `/users` | Ready | `setup:view` | `/users/new`, `/users/roles`, `/users/roles/new`, `/users/roles/:id`, `/users/accounting-firms`, `/users/accounting-firms/invite` |
| | Sales | `/settings/sales` | Ready | `setup:view` | Invoice design `/settings/form-styles`, `/settings/form-styles/edit` |
| | Expenses | `/settings/expenses` | Ready | `setup:view` | |
| | Time | `/settings/time` | Ready | `setup:view` | |
| | Advanced | `/settings/advanced` | Ready | `setup:view` | `/settings/custom-fields`, `/settings/reports`, automatic actions `/workflows`, `/backup-restore` |
| | Import data | `/import-data` | Ready | `setup:view` | `/import-data/open-invoices`, `/import-data/open-bills`, `/import-data/chart-of-accounts`, `/export-data` |
| | Integrations | `/platform` | Ready | `platform:view` | ERP link, API keys, webhooks |
| | Audit log | `/audit` | Ready | `audit:view` | `/controls`, unusual entries and sign-off `/assurance` |

## Old links that redirect

| Old | New |
|---|---|
| `/accounts` | `/accounting/chart-of-accounts` (already works) |
| `/recurring-journals`, `/banking/recurring-transaction-types` | `/accounting/recurring-transactions` |
| `/banking/integration-transactions` | `/banking/transactions` (same page today) |
| `/accounting/my-accountant` | `/setup` (same page today) |
| `/reports` | `/reports/standard` (already works) |
| `/settings` | `/settings/company` (same page today) |
| `/settings/forms` | `/settings/form-styles` (same page today) |
| `/lists` | `/products-services`; it is only a page of links, all of which have a place above |

Every other address stays as it is.

## Menu entries that go away

They have no page of their own; each opens a page listed above: Overview (Sales, Customers, Team, Projects), Sales transactions, Sales orders, Opportunities, Proposals, Contracts, Reviews, Payroll, Marketing. "All apps" and the second menu column go too, which frees half the phone screen.

## Top bar and + New

- **+ New:** Invoice, Expense, Bill, Payment received, Customer. **More** lists every other form in the table.
- **Also on top:** company switcher, search, notifications, help, account.
- **Counts:** only on the three entries marked (count).
- **Clicks:** any entry is 2 clicks: open the group, choose the entry. Its tabs, and a single report, take one more, or go straight there from search.

## Who sees what

The ERP sends four roles that matter here. Entries a role cannot open are not shown.

| Role | Sees |
|---|---|
| Owner, Admin | Everything |
| Accountant | Everything |
| Branch manager | All groups, view only for most. No Import statement |
| Seller | Nothing: the role has no access to the books today |

Two permissions change in 1B: Projects moves from `setup:view` to `project:view`, which already exists. Users and settings pages open for branch managers today; they will be marked view only where the role cannot save.
