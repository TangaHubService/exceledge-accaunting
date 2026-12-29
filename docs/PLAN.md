# Make Exceledge Accounting work like QuickBooks, plus Rwanda extras

## Context
You want the accounting app (`exceledge-accaunting`) to do everything QuickBooks Online does, with useful extras on top. It already covers most daily accounting. This plan closes the rest and builds on the 8-phase parity work already started.

**Your decisions**
- **Stock:** chosen per company. ERP-linked companies keep the ERP as stock owner; accounting-only companies get QuickBooks-style stock.
- **Sign-up:** a business can start from the accounting app, while the ERP still creates the account behind it.
- **Outside services:** mobile money, receipt reading and an AI assistant are in. Live bank feeds are out; statement upload stays.

**What "100%" covers:** every row in the comparison below. It leaves out live bank feeds, a public app marketplace, an app-store mobile app and US-only features such as US tax forms.

## Comparison with QuickBooks

Based on the newest code, branch `feat/billable-time`, which is not yet on `main`. QuickBooks behaviour comes from your guide and the earlier audit, not from testing QuickBooks itself.

| Area | Already works | Still missing | Phase |
|---|---|---|---|
| Accounting | Chart of accounts, journals, opening balances, period lock, budgets, multi-currency, trial balance | Class and location on every form; recurring journals and other types created automatically | 2, 4 |
| Sales | Estimates, invoices, receipts, deposits, credit notes, refunds, statements, reminders, late fees, price rules | Recurring invoices emailed; "viewed" status; pay online | 4, 8 |
| Purchases | Bills, approval, batch payment, credits, billable expenses, purchase orders for services | Stock items on orders; automatic use of supplier credits | 3, 4 |
| Stock | FIFO or average cost, adjustments, valuation, low-stock alert | Stock moving from invoices and bills; bundles; quantity on order | 3 |
| Banking | CSV, OFX, QIF and CAMT import, matching, rules, reconciliation | Excel statements; choosing received payments when making a deposit | 4 |
| Reports | Statements, ledgers, ageing, VAT, KPIs, custom reports, export | Emailed on a schedule; journal opens its source document | 5 |
| Projects and time | Billable time on invoices, project income and cost | Labour cost; project carried on every document | 2 |
| Imports | 8 types | 19 types, and a guided move from QuickBooks | 6 |
| Settings | Sales, expenses and time work | Language, date format, duplicate number warnings, automatic sign-out, pre-filled forms | 4 |
| Platform | Roles, audit log, approvals, backup, read-only API | API that can write, more webhooks, change feed, sandbox company, phone-friendly install | 9 |
| Sign-up | ERP users only | Sign-up from the accounting app | 7 |
| Receipt reading and AI | Receipt photo inbox, typed by hand | Reading the photo; assistant | 8 |

**Already ahead or extra:** Rwandan VAT and withholding tax, approvals and fixed assets for every company, and ledger entries protected by the database. Through the ERP: RRA receipts, Rwandan payroll and POS.

## Phases
Each item is its own branch and pull request. Size: S, M, L, XL.

### 1. Get finished work onto `main` (S)
- Pull request 7 (expense settings) was merged into `feat/sales-settings`, not `main`. `feat/billable-time` contains it plus billable time, and currently merges into `origin/main` without conflicts.
- Rerun all checks, then open one pull request from `feat/billable-time` to `main`.
- Fix the 5 tests that fail because their fixed dates have passed: `supplier-credits`, `supplier-management`, `supplier-profile`.
- Update `QUICKBOOKS_ERP_GUIDE_COMPLETED.md` and commit it.
- The main checkout has many uncommitted changes and deletions I did not make. I will not touch them.

### 2. Class, location and projects everywhere (L)
- `JournalLine` and `GlEntry` already carry `costCentre`, `project` and `branchId`. Use cost centre as "class" and branch as "location"; add no new ledger columns.
- Add the fields to document lines and pass them through the invoice, bill, expense, bank and journal services.
- Turn on **Track classes** and **Track locations** in `AdvancedSettings.tsx`. Add profit and loss by class and by location.
- Add a labour cost rate to time and show it in `projectFinancials` as a management figure, not a posting.

### 3. QuickBooks-style stock for accounting-only companies (XL)
- Add `stockOwner` (`ERP` or `ACCOUNTING`, default `ERP`) to `InventoryAccountingSettings`. Chosen in setup and locked once stock exists.
- `ACCOUNTING` mode:
  - Invoices and sales receipts take stock out and post cost of sales.
  - Voids, corrections and credit notes return it at its original cost.
  - Bills and item receipts bring it in.
  - ERP stock events are refused and shown in Exceptions, so stock is never counted twice.
- Reuse `recordMovement`, `postStockDocument`, `buildInventoryMovementLines` and `createItemReceipt`. Document, stock movement and journal commit together through `inTransaction`.
- Enforce the existing `negativeInventoryPolicy`. Add bundles, stock items on purchase orders with part receipt, and quantity on order.
- Update the stock rule in `AGENTS.md` to match your decision.
- **Known difference:** a backdated purchase will not recalculate the cost of later sales.

### 4. Daily-use gaps (L, several small pull requests)
- Email recurring invoices using `emailInvoice`, and create every sensible recurring type automatically in `recurring-templates.service.ts`.
- Deposit screen lists received payments to group.
- "Viewed" status through a private invoice link.
- Optional automatic use of supplier credits, and automatic invoicing of unbilled time and costs.
- Excel bank statements.
- Remaining Advanced settings, including Kinyarwanda and French.

### 5. Reports (M)
- Scheduled report emails using the existing automation jobs and email outbox.
- Every journal and report line opens its source document.
- Exempt and zero-rated ERP sales appear in the VAT return, using data from the ERP track.

### 6. Imports and moving from QuickBooks (L)
- Build the 19 remaining import types on the existing CSV importer. Each previews first, reports errors by row, and posts through the normal services.
- Add a guided QuickBooks move that ends by comparing the trial balance and ageing with the QuickBooks export. **Needs a sample export from you.**

### 7. Sign-up from the accounting app (M)
- The sign-up screen calls the ERP's existing `/auth/signup` and organization creation, then opens accounting setup.
- New businesses default to `stockOwner = ACCOUNTING`.
- The ERP may need a small change so an accounting-only business does not see POS setup.

### 8. Outside services (L)
- **Mobile money:** pay link on the invoice. A confirmed payment creates the receipt once, even if the provider notifies twice. The ERP already uses Paypack, so start there.
- **Receipt reading:** fills in a draft expense in the existing receipt inbox. A person always confirms before posting.
- **AI assistant:** answers from the company's own reports within the user's permissions, and suggests categories. It never posts. Off until a company turns it on, because its data goes to an outside service.
- Until an account is connected, each says "Not available yet". **Needs provider accounts from you.**

### 9. Platform (L)
- Write access for API keys with separate permissions, more webhook events, a change feed and a sandbox company.
- Make the web app installable on a phone, with invoice, expense and receipt photo screens that suit it.

### ERP track (separate repository, can run alongside phases 2 to 6)
ERP-linked companies cannot trust their books until this is done, so start it right after phase 1.
1. Stop giving up on undelivered events; add a screen to see and resend them. Locally, 633 of 756 were given up on.
2. Send cancelled and corrected sales.
3. Send expenses.
4. Send supplier bills for RRA purchases and imports.
5. Add customer name, tax category and RRA receipt number to sales. Add an accounting rule for production.
6. **RRA receipts for invoices made in the accounting app**, issued through the ERP. Confirm the method with RRA first. Until then, accounting-only VAT businesses cannot issue RRA receipts from this app, so do not sell it to them as complete.

## Main files
- `Backend/prisma/schema.prisma`, with additive migrations only
- `Backend/src/modules/`: `ar/ar.service.ts`, `ap/ap.service.ts`, `commercial/commercial.service.ts`, `inventory/inventory.service.ts`, `inventory/stock-documents.service.ts`, `books/recurring-templates.service.ts`, `workspace/projects.service.ts`
- `Frontend/src/pages/`: `txn/SalesDocForm.tsx`, `txn/SupplierTxnForms.tsx`, `txn/OtherTxnForms.tsx`, `settings/AdvancedSettings.tsx`, `ImportData.tsx`
- ERP: `Backend/src/services/accounting-outbox.service.ts`, `Backend/src/controllers/sales.controller.ts`, `expense.controller.ts`

## Verification
For every pull request, on throwaway databases only:
- Backend: `npx tsc --noEmit`, `npx prisma migrate deploy`, `npx vitest run`; the domain tests; `npm run build` in Frontend.
- `docs/accounting-audit/evidence/run.sh` for posting, VAT or report changes; it must end with 0 FAIL.
- New tests for each feature, including voids, corrections, closed periods, double submission and another company's data.
- Click through the finished flow in the browser.

Phase-specific checks:
- **Phase 3:** stock value equals the ledger after buy, sell, return, void and correct, in both costing methods. ERP-linked results stay unchanged.
- **ERP track:** run both systems together with a simulated tax device: sale, refund, cancel, correct, expense and purchase, then compare the ERP totals with the books. Repeat with accounting switched off for an hour; nothing may be lost.

"Done" in the comparison means it passed these checks. After each phase I update `QUICKBOOKS_PARITY_REPORT.md`.

## What happens on approval
I start phase 1 only: run the checks and prepare the branch. I ask before committing, pushing or opening a pull request.
