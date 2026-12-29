# QuickBooks Online parity report

Work runs phase by phase, one branch and pull request per phase, so each change to the accounting engine can be reviewed on its own. This report grows with each phase.

`docs/PLAN.md` now sets the phases and their order. The numbers below are this report's own.

| Phase | Scope | Branch | State |
|---|---|---|---|
| 1 | Time settings and billable time | `feat/billable-time` | Done and committed; not on `main` yet. Rechecked on `feat/quickbooks-parity-phase-1`, see `docs/BUILD_PROGRESS.md` |
| 2 | Class and location tracking | — | Not started |
| 3 | Remaining Advanced settings | — | Not started |
| 4 | Projects and accounting integration | — | Not started |
| 5 | Automatic invoicing and bill payment allocation | — | Not started |
| 6 | Remaining data imports | — | Not started |
| 7 | Inbox and Wallet readiness | — | Not started |
| 8 | Full regression and accounting verification | — | Not started |

## Initial assessment (Time)

Before Phase 1:

- **Time settings**: all three rows (first day of week, service field, billable time) were shown as "Not available yet". Nothing read them.
- **Time entry**: single activities and weekly timesheets saved to `time_activities`, but:
  - the service list was hard-coded (Consulting, Bookkeeping, Advisory), not Products and services;
  - the week was always Sunday to Saturday, with a week picker that had only the current week;
  - billable amounts always showed RWF 0.00 and no rate could be entered;
  - "Copy last timesheet" showed a success message and did nothing; Export, Print, Settings, Learn more and Give feedback buttons did nothing;
  - only employees could record time, not contractors;
  - time could not be edited, only deleted by team managers.
- **Billing**: time was never linked to invoices. The "Unbilled time" report listed all billable time, even after it was invoiced.
- **Billable expenses** (finished in the Expenses settings work) were the reference: bill lines carry `billedInvoiceId`, claimed by one invoice with a conditional update and freed on void. Two gaps in it were found and fixed here (see Accounting integrity).

## Phase 1: what was built

### Time settings, and what each one does

| Setting | Stored | Default | Effect when on | Effect when off |
|---|---|---|---|---|
| First day of work week | `settings/time-general.firstDay`, company | Sunday | Weekly timesheets start on that day. The server refuses a timesheet whose `weekStart` isn't that weekday, or whose days fall outside that one week. | — |
| Show service field | `settings/time-sheet.service`, company | On | Time entries pick a service from Products and services (service items only). Its price is the default hourly rate. | The service field is hidden; the server refuses a service on time ("Turn on the service field…"). |
| Allow time to be billable | `settings/time-sheet.billable`, company | On | Time can be marked billable for a customer and added to that customer's invoice. | The billable checkbox and rate are hidden; the server refuses billable time and refuses invoice lines that bill time; unbilled time isn't offered on invoices. |

Settings save through the existing company settings endpoint, which needs `setup:prepare`. The server reads them on every time and invoice request (`timePrefs` in `Backend/src/lib/company-settings.ts`), so they can't be bypassed from the browser.

### Billable time workflow

1. An employee **or a contractor (supplier)** records time: a single activity (duration, or start and end time with a break) or a weekly timesheet.
2. Time is put on a customer, optionally a project, and a service. Choosing a project fills in its customer; a project of another customer is refused.
3. Time is marked billable. A customer is required, as in QuickBooks.
4. The hourly rate is settled when the time is saved, in this order: the rate typed, else **the customer's own rate for that service**, else **the service's sales price**. If none is set, the save is refused. The rate is stored on the entry, so later price changes don't reprice recorded time.
5. On a new or corrected invoice, choosing the customer shows **Billable time for this customer** with Add per entry and Add all.
6. Each entry becomes a line: service, service date, hours as quantity, the rate, the service's tax code and income account, and a description with the person, date and duration.
7. Quantities, rates, tax and totals go through the normal invoice pricing and journal (`priceDocumentLines`, `postBalanced`). Recording time posts nothing.
8. When the invoice posts, each entry is claimed by that invoice with a conditional update in the same transaction.
9. A second invoice for the same entry is refused, and nothing of that invoice is saved. The same entry twice on one invoice is refused. Time for another customer, or not billable, is refused.
10. Voiding the invoice frees its time. Correcting the invoice frees time whose line was removed and claims time added. Invoices are never deleted (posted documents are reversed, not deleted), so void is the path that restores eligibility.

Billed time can't be edited or deleted until it is freed. Unbilled time can be changed by the person who entered it or by a team manager.

### Screens

- **Settings › Time**: all three settings work.
- **Team › Time tracking** (`/time`, new): every entry in a period, filter by unbilled, billed or not billable, rate, amount, status with the invoice number, View invoice, Edit, Delete (with confirmation).
- **Single time activity**: employees and contractors, customer, project, service from Products and services, billable with rate (shows where the default comes from), start and end time with break, billable amount; opens existing entries for editing.
- **Weekly timesheet**: weeks follow the setting, previous and next week, project, service and rate per line, live billable amounts per line and in total, and a working **Copy last timesheet** that loads the person's previous week.
- **Invoice**: Billable time for this customer panel; corrections keep the links.
- **Customer › Overview › Billing rates** (new): set or remove this customer's hourly rate per service, next to the service's standard rate.
- **Reports**: Unbilled time (now really unbilled), Billed time (new), Time by customer (new), Customer profitability (new).

Buttons that did nothing on the time screens were removed; the Settings icon now opens Time settings.

### Database migration

`Backend/prisma/migrations/20261201120000_billable_time/migration.sql`, additive only:

- `time_activities`: `supplierId`, `itemId`, `startTime`, `endTime`, `breakMinutes` (default 0), `billedInvoiceId`, plus indexes on `(companyId, customerId)` and `billedInvoiceId`.
- `ar_invoice_lines`: `timeActivityId`, `billableLineId`, so an invoice correction knows what each line bills.
- `customer_billing_rates` (new): `companyId`, `customerId`, `itemId`, `hourlyRate`, unique per company, customer and service.

Existing rows keep working: new columns are nullable or defaulted. `prisma migrate diff` shows no drift between migrations and schema.

### API

| Method and path | Change | Permission |
|---|---|---|
| `GET /api/v1/team/time` | New filters `status` (unbilled, billed, nonbillable), `customerId`, `supplierId`; returns `amount` and `invoiceNumber` | `team:view` |
| `GET /api/v1/team/time/:id` | New | `team:view` |
| `POST /api/v1/team/time` | Contractors, service item, start and end time, rate lookup, settings enforced | `team:view` |
| `PUT /api/v1/team/time/:id` | New; refused once billed | Entered it, or `team:manage` |
| `DELETE /api/v1/team/time/:id` | Refused once billed; now open to the person who entered it | Entered it, or `team:manage` |
| `POST /api/v1/team/time/weekly` | `weekStart`, contractors, service, rate, project; week checked against the setting | `team:view` |
| `GET /api/v1/time-billing/customers/:id/unbilled` | New: unbilled time with the invoice line it makes | `ar:view` |
| `GET /api/v1/time-billing/rates` | New | `ar:view` |
| `PUT /api/v1/time-billing/rates` | New: create or change a customer's rate for a service | `ar:manage` |
| `DELETE /api/v1/time-billing/rates/:id` | New | `ar:manage` |
| `POST /api/v1/ar/invoices` | Lines accept `timeActivityId` | `ar:manage` |
| `PUT /api/v1/ar/invoices/:id` | Lines accept `timeActivityId` and `billableLineId`; links kept, freed or claimed | `ar:manage` |
| `GET /api/v1/books/detail-reports/{billed-time,time-by-customer,customer-profitability}` | New reports | `team:view`, `report:view` |

Rate changes and time edits and deletes are written to the audit log with before and after values.

### Files

Created:
- `Backend/prisma/migrations/20261201120000_billable_time/migration.sql`
- `Backend/src/modules/workspace/time-billing.service.ts`, `time-billing.routes.ts`
- `Backend/tests/billable-time.test.ts`
- `Frontend/src/lib/time.ts`
- `Frontend/src/pages/TimeActivities.tsx`

Changed:
- Backend: `prisma/schema.prisma`, `src/app.ts`, `src/lib/company-settings.ts`, `src/modules/ar/ar.service.ts`, `ar.routes.ts`, `customers.service.ts`, `src/modules/books/detail-reports.service.ts`, `src/modules/workspace/team.service.ts`, `workspace.routes.ts`, `tests/design-screens.test.ts`
- Frontend: `App.tsx`, `components/team/SingleTimeActivity.tsx`, `WeeklyTimesheet.tsx`, `components/txn/lines.tsx`, `lib/app-hub-nav.ts`, `reports.ts`, `session.tsx`, `team-dummy.ts`, `types.ts`, `pages/CustomerDetail.tsx`, `Employees.tsx`, `reports/ReportViewer.tsx`, `settings/TimeSettings.tsx`, `txn/SalesDocForm.tsx`

### Accounting integrity

- Recording, editing or deleting time posts nothing. A test checks the journal count doesn't change.
- Only the invoice posts, through `createAndPostJournal` via the existing invoice service, inside the invoice's transaction. A test checks the income account is credited exactly the time's value (70,000 for 1:30 at 20,000 plus 1:20 at 30,000).
- Claims are conditional updates scoped by company, customer, billable flag and current claim, so two invoices can't bill the same time.
- The integrity run reports 0 errors after billing, correcting, voiding and re-billing.
- Two gaps in billable expenses, found while reusing them, are fixed:
  - Correcting an invoice left its bill lines marked as charged even when their line was removed. Corrections now free and claim bill lines the same way as time.
  - Merging customers didn't move bill lines' customer, so the merged customer's billable costs disappeared. Merge now moves bill lines and billing rates (the target's rate wins on a clash), and updates the customer name stored on time.

### Test results

| Check | Result |
|---|---|
| `npx tsc --noEmit` (Backend) | Pass |
| `npx prisma migrate deploy` on a throwaway database | Pass |
| `npx vitest run` (Backend) | 51 files, 424 tests pass |
| `npx vitest run` (domain) | 6 files, 109 tests pass |
| `npm run build` (Frontend) | Pass |
| `docs/accounting-audit/evidence/run.sh` | 80 PASS, 0 FAIL, 0 PARTIAL |
| Browser check on a local build | Week follows the setting; timesheet saved with RWF 70,000 billable; invoice offered 3 entries, posted INV-2026-000004 for 90,000; entries then show as billed and locked; billing rate card shows standard and customer rate. No console errors. |

New tests in `billable-time.test.ts` cover: settings refusing billable time and services; weeks bound to the configured first day; start, end and break; contractors; rate order (typed, customer, service); project and customer consistency; no ledger posting from time; billing once, duplicate and wrong-customer refusal, billed time locked, correction freeing a line, void freeing all, re-billing, integrity; permissions (another user can't delete your time, a manager can); company isolation; and all four time reports.

One existing test changed: `design-screens.test.ts` recorded billable time with no customer. That is now refused, as in QuickBooks, so the test now gives a customer.

The audit harness writes `docs/accounting-audit/evidence/run.txt` and `results.json`; they are left untracked in the worktree.

### Phase 1 limitations

- **Labour cost**: time has no cost rate, so customer and project profitability don't include labour. Cost rates belong to Projects (Phase 4).
- **Employee billing rates** (QuickBooks Advanced): not built. Rates come from the customer and service, or are typed.
- **Grouping**: each time entry becomes its own invoice line. QuickBooks can also group time by service on one line.
- **Sales receipts**: billable time can only go on invoices.
- **Weekly timesheets** take a duration per day, not start and end times.
- **Contractors** are any supplier; there is no contractor flag on suppliers.
- **Project income**: invoices made from project time are not yet tagged to the project. That comes with Projects (Phase 4).
- **Access**: the time screens now need `team:view` (they needed `setup:view`, but the API already needed `team:view`), so roles without it no longer see screens they couldn't use.

## Comparison matrix

| Feature | Previous Status | Current Status | QuickBooks Parity | Test Result | Remaining Gap |
|---|---|---|---|---|---|
| First day of work week | Not implemented | Fully implemented | Yes | Pass | — |
| Show service field on timesheets | Not implemented | Fully implemented | Yes | Pass | — |
| Allow time to be billable | Not implemented | Fully implemented | Yes | Pass | — |
| Single time activity | Partially implemented | Fully implemented | Yes | Pass | — |
| Weekly timesheet | Partially implemented | Fully implemented | Mostly | Pass | No start and end times per day |
| Employee and contractor time | Partially implemented (employees) | Fully implemented | Yes | Pass | No contractor flag on suppliers |
| Billable and non-billable hours | Partially implemented | Fully implemented | Yes | Pass | — |
| Customer-specific billing rates | Not implemented | Fully implemented | Mostly | Pass | No employee billing rates |
| Service-based billing rates | Not implemented | Fully implemented | Yes | Pass | — |
| Add billable time to invoice | Not implemented | Fully implemented | Mostly | Pass | One line per entry; not on sales receipts |
| Duplicate billing prevention | Not implemented | Fully implemented | Yes | Pass | — |
| Restore time on void or correction | Not implemented | Fully implemented | Yes | Pass | — |
| Unbilled time report | Partially implemented (wrong) | Fully implemented | Yes | Pass | — |
| Billed time history | Not implemented | Fully implemented | Yes | Pass | — |
| Customer profitability | Not implemented | Partially implemented | Partly | Pass | No labour cost (Phase 4) |
| Project profitability with time | Partially implemented | Partially implemented | Partly | — | Labour cost and project income (Phase 4) |
| Class tracking | Not implemented | Not implemented | No | — | Phase 2 |
| Location tracking | Not implemented | Not implemented | No | — | Phase 2 |
| Language and date format | Not implemented | Not implemented | No | — | Phase 3 |
| Duplicate cheque and journal number warnings | Not implemented | Not implemented | No | — | Phase 3 |
| Automatic sign-out | Not implemented | Not implemented | No | — | Phase 3 |
| Pre-fill forms | Not implemented | Not implemented | No | — | Phase 3 |
| Product news emails | Not implemented | Not implemented | No | — | Phase 3 |
| Projects module | Partially implemented | Partially implemented | Partly | — | Phase 4 |
| Automatically invoice unbilled activity | Not implemented | Not implemented | No | — | Phase 5 |
| Automatically apply bill payments | Not implemented | Not implemented | No | — | Phase 5 |
| Imports: 8 working types | Fully implemented | Fully implemented | Yes | Not retested here | Phase 6 regression |
| Imports: remaining 19 types | Not implemented | Not implemented | No | — | Phase 6 |
| Inbox | Requires external service | Requires external service | No | — | Phase 7 |
| Wallet | Requires external service | Requires external service | No | — | Phase 7 |

## Next steps

Phase 2 (class and location tracking) adds dimensions to journal lines and reports, so it touches the posting engine and every transaction form. It should start from this branch once Phase 1 is reviewed and merged.
