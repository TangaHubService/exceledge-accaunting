# Build progress

Order and scope: `docs/PLAN.md`. Update this file after every slice.

**Now:** all nine phases are merged into `main`. Fixes found afterwards are on `chore/green-checks`. What still needs an outside account, a decision or the ERP is under "Before customers use it".

## Phase 1: finished work ready for `main`

**A user can now:** put customers and tags on bill lines, bill those costs to the customer, record time (single or weekly), bill it, and void the invoice to make both billable again.

| Fixed in this phase | Where | Test |
|---|---|---|
| Balance sheet listed input VAT as an asset, so total assets were too high. Input and output VAT now sit together on the side the net falls. The ledger is unchanged | `reports.service.ts` `netVatLines` | `money-check.test.ts` |
| Expenses, Fixed assets and Tax failed the first time a new company opened them | `ensureExpenseCategories`, `ensureFaCategories`, `ensureTaxSettings` | `first-open.test.ts` (failed before) |
| "Print later" could still show after printing: the PDF was sent before the status was saved | `ar.routes.ts` | `sales-settings.test.ts` (failed before) |
| Between midnight and 2 am some forms used yesterday's date (UTC, not Kigali) | screens now use `isoDay` | live only |
| Clicking Create, Bookmarks, Reports or All apps closed the menu that hovering had opened | `Shell.tsx` | live only |
| Messages covered the Save buttons; tags stayed on the bill form after saving; bill header ran off the screen; dashboard chart split its months over two rows | `styles.css`, `SupplierTxnForms.tsx` | live only |
| After scrolling down a long form, a refused save looked like nothing happened: the error was out of sight at the top. It now scrolls into view, and nothing typed is lost | `useShowError` in `forms.tsx`, used by all forms | live only |
| The bill form offered to "autofill" from PDFs and photos but only attached them; it now says reading them is not available yet. The inventory form said it kept a document it had dropped; it now accepts CSV only | `SupplierTxnForms.tsx`, `OtherTxnForms.tsx` | live only |
| Five tests failed because their fixed dates had passed; several more suites would have failed from 1 January | `tests/clock.ts` `pinToday`, `tests/helpers.ts` | the same tests, assertions unchanged |

### Checks

Results are filled in under "Last full run" below.

Live test, in a throwaway company through the screens: expense settings, bill with tags and a billable line, single and weekly time, invoice from both, void. Double-clicked every save: one record each. Refused as expected: another company reading or voiding, a seller adding a bill or changing settings, billing time twice, deleting billed time, a negative quantity, a bill dated in a locked month. All 136 fixed page addresses opened at 1440, 768 and 375 px, and the 36 reports the list opens in the viewer.

### Money check (RWF, purchases expensed)

| Result | Expected | Actual |
|---|---:|---:|
| Bank | 5,032,000 | 5,032,000 |
| Customers owe | 83,200 | 83,200 |
| Stock value | 0 | 0 |
| Owed to suppliers | 141,600 | 141,600 |
| VAT to pay | 3,600 | 3,600 |
| Net sales | 240,000 | 240,000 |
| Purchases | 220,000 | 220,000 |
| Profit | -30,000 | -30,000 |
| Total assets | 5,115,200 | 5,115,200 (was 5,154,800 before the VAT fix) |

The eight documents were entered through the API and read back on the screens. `Backend/tests/money-check.test.ts` repeats this check.

## Phase 1B: menu, design foundation and lists

**A user can now:** find every page in two clicks from one side menu that shows only what their role allows; collapse it to icons, or slide it in on a phone; create anything from **+ New**; search customers, documents, amounts and pages (Ctrl or Cmd K); switch company; read the shell in English, Kinyarwanda or French; see four plain answers on the dashboard with each number opening its details; follow a setup checklist; and create the next financial year in one click.

New list pages, with search, tabs, dates, paging, export and a side panel that has its own link: Estimates, Sales receipts, Payments received, Credit notes and refunds, Unbilled time and costs, Bills, Bill payments, Purchase orders, Goods received, Supplier credits, Stock adjustments, Import statement, Match transactions. Old links redirect.

| Found by testing, fixed | Test |
|---|---|
| Opening search blanked the whole app in new Chrome versions. Any page fault did the same; it now shows a message with a way out | live only |
| Invoices, bills, credits, payments, bank entries, expenses and tax payments took the year in their number from today, not from the document. A January invoice typed in December was `INV-2026-…` | `numbering-year.test.ts` (failed before) |
| 17 pages scrolled sideways on a phone, 2 on a tablet, 1 on a desktop | swept 157 addresses at 375, 768 and 1440 px |

Removed as unused or fake: the old mega menus, the app hub, fake inbox, integrations and screen-share windows, the AI side panel that answered nothing, and task attachments that were never saved. `Edit layout` on the dashboard was removed because it never saved.

**Checks:** backend 444 tests (`lists.test.ts`, `numbering-year.test.ts` new), domain 109, build clean, audit scenarios 80 pass and 0 fail. Money check unchanged from phase 1. Live: search, + New, company switch, language, slim and phone menus, bill panel, statement matching, empty invoice (errors beside fields), double-clicked Save (one invoice), January 2027 invoice, seller refused every list, another company's bill gives 404.

**Not tested or not finished**
- Only the shell, lists, dashboard and menus are translated. Older pages and forms are still English. The Kinyarwanda needs a native reader.
- `/users` needs the ERP running.
- Sales receipts made before this phase, without a project, appear under Invoices: nothing in the old data tells them apart.
- Expenses open the list on that day, not a side panel.

## Phase 2: class, location and projects everywhere

**A user can now:** turn on classes and locations in Advanced settings; choose a class and project on each line, and a location on the whole transaction, for invoices, estimates, sales receipts, credits, refunds, bills, purchase orders, supplier credits, cheques, card credits, deposits, journals and expenses; be warned when a line has no class; create locations in this app without the ERP; read profit and loss by class, by location and by project, side by side; and see each project's real income, costs and labour cost.

| Found, fixed | Test |
|---|---|
| Project income and costs came from a list kept in the browser, tax included. They now come from the ledger, before tax | `dimensions-documents.test.ts` |
| `lists.test.ts` failed at random: it refunded from whichever cash account came first. It now refunds from the account holding the money | itself, 3 runs |

Labour cost is hours at each person's cost per hour (Team, Employees). It is a management figure, never posted, and only people who may see pay can see it. The rate is stored unencrypted, unlike basic salary.

**Checks:** backend 453, domain 109, audit scenarios 80 pass and 0 fail. Live: each form saved with tags, an invoice corrected (location and project kept), figures added up by hand against all three reports, a seller refused, a duplicate location refused.

**Not tested:** posting an expense with tags on screen. The test user can't approve their own expense, which is right; the automatic test covers it.

## Phase 3: stock kept in this app, for companies without the ERP

**A user can now:** choose in Company setup, Stock, where stock is kept and how it is valued (first in, first out, or average cost), until the first stock is recorded; create or import stock items with what is already on the shelf; buy stock on a bill, or receive it first and bill it later; sell it on invoices and sales receipts, which post the cost of sales by themselves; bring it back with a void, a correction, a credit note or a refund, at the cost it left at; send it back with a supplier credit; cancel goods received by mistake; sell bundles, which open into their items on the form; and see what is on order.

Companies linked to the ERP work exactly as before: their documents here never move stock. A company that keeps stock here refuses the ERP's stock movements, and they show in Exceptions.

| Rule | Behaviour |
|---|---|
| Selling more than there is | Refused by default. If the company allows it, cost of sales uses an estimate and is put right when the goods arrive |
| Voiding a bill after its goods were sold | Refused, with advice to enter a supplier credit |
| Returned goods that are damaged | Clear "Put the returned items back in stock" |
| A bill dated before a sale already entered | The earlier sale's cost is not recalculated. This is the known difference from QuickBooks |

| Found by testing, fixed | Test |
|---|---|
| **Voiding a supplier bill in a foreign currency applied the exchange rate twice.** A 80 dollar bill at 1,350 posted back 145.8 million instead of 108,000. Older than this work, so check any real company that voided one | `foreign-documents.test.ts` (failed before) |
| Ticks on the setup checklist were stretched into ovals | live |

### Money check, live, through the API

| Result | FIFO expected | FIFO actual | Average expected | Average actual |
|---|---:|---:|---:|---:|
| Bank | 5,032,000 | 5,032,000 | 5,032,000 | 5,032,000 |
| Customers owe | 83,200 | 83,200 | 83,200 | 83,200 |
| Stock value | 96,000 | 96,000 | 88,000 | 88,000 |
| Owed to suppliers | 141,600 | 141,600 | 141,600 | 141,600 |
| VAT to pay | 3,600 | 3,600 | 3,600 | 3,600 |
| Net sales | 240,000 | 240,000 | 240,000 | 240,000 |
| Cost of sales | 124,000 | 124,000 | 132,000 | 132,000 |
| Profit | 66,000 | 66,000 | 58,000 | 58,000 |
| Total assets | 5,211,200 | 5,211,200 | 5,203,200 | 5,203,200 |

**Checks:** backend 486 (`own-stock.test.ts` has 32), domain 109, audit scenarios 80 pass and 0 fail. Live on screen: stock setup, items with opening stock, a bundle on an invoice (Save clicked twice, one invoice), a stock bill, a return, a cancelled receipt; stock and ledger agreed at 128,000, also added up by hand.

**Not finished:** cheques, expenses and journals can't buy stock; use a bill. Stock is kept in one place, so there are no transfers between branches. Selling below zero then buying was tested automatically, not on screen.

### Known problems

- Reports and dates the server fills in still use the UTC day, so between midnight and 2 am they can show yesterday. Posting a document dated today works at any hour.
- **Before 1 January:** every company must create its 2027 year (one click on the dashboard), or nothing dated after 31 December can post.

### Not tested

- Users and roles: the page needs the ERP running.
- Real email delivery: messages were captured, not sent.
- An automated browser test of the main flow: Playwright is not installed and needs approval.
- Whether the branch still merges cleanly into the newest `main`: GitHub could not be reached.

## Phase 4: daily use

**A user can now:** have recurring invoices, bills and other entries made and emailed by themselves; choose received payments when making a deposit; let supplier credits be used automatically; have unbilled time and costs invoiced automatically; upload Excel bank statements; see when a customer opened an invoice; be warned about duplicate numbers; see every email sent and resend a failed one; be signed out when idle; and choose a language.

**Not tested on screen:** idle sign-out, resending a failed email, automatic invoicing, automatic supplier credits. Automatic tests cover the last three.

## Phase 5: reports

**A user can now:** open the source document from journal and report lines, see "Entries in the books" on a document, and have reports emailed on a schedule. 13 more reports are worked out on the server.

**Not finished:** exempt and zero-rated ERP sales in the VAT return need data from the ERP. Some standard reports still say "not connected". Custom reports and favourites are kept on one device only. A schedule stops when its owner loses access through Users and roles here; a change made only in the ERP is not noticed.

## Phase 6: imports and moving from QuickBooks

**A user can now:** import 19 more kinds of record, each checked before saving; and follow a guided move from QuickBooks that ends by comparing balances.

**Not finished:** the comparison has not been tried with a real QuickBooks export. Bank-type imports do not split VAT, and employee pay and bank details are not imported.

## Phase 7: sign-up

**A user can now:** create an account and a business from this app and start with recommended settings. The ERP still holds the account.

**Tested against a stand-in ERP only.** Layout checked at 375, 768 and 1440 px; the full flow at 375 px.

## Phase 8: outside services

**A user can now:** connect a Paypack account so customers pay an invoice from a link; follow each payment; have a receipt photo read into a draft expense; and ask questions answered from reports they may open. The AI helpers are off until a company turns them on, and can't post, change or delete anything.

**Tested against local stand-ins only.** No real payment and no real Claude request has been made. Paypack's documentation could not be reached, so the shape of its answers must be confirmed. Its fee is shown but not posted.

## Phase 9: platform

**A user can now:** let another system add customers, suppliers, invoices, payments received, credit notes, bills and draft expenses with an API key; hear about 14 more events by webhook; read what changed since a point in time; use a practice company; install the app on a phone; and take a receipt photo from the phone's camera.

| Rule | Behaviour |
|---|---|
| What a key can change | Only the routes in `API_KEY_WRITES`. Never voids, refunds, supplier payments, approvals, journals or settings |
| Repeated request | Every POST with a key needs an `Idempotency-Key`; the same one never creates two records |
| Expenses from a key | Saved as drafts; a person submits and posts them |
| Audit log | Shows the person who issued the key, with the role `API_KEY` |
| Webhooks and change feed | Carry the record's kind and id, not its contents. Read from the audit log, so a refused document is never announced |
| Change feed | Changes appear about 65 seconds late, so none is skipped. ERP sales are not listed |
| Practice company | Own books, same people and access. Never emails and can't take payments. Starting again sets the old one aside, because posted entries are never deleted |
| Phone app | Keeps only the app's own files on the device, never company data. Without internet it says so |

**Checks:** `platform-api.test.ts` (13 tests). Live at 375 and 1440 px: created and restarted the practice company, issued a key, sent one invoice twice at once (one made), void refused, added a webhook. In Chrome: no install problems, offline page shown.

**Not tested:** installing on a real phone, the camera on a real phone, and a webhook reaching a real outside address.

## Sidebar check: nothing made up, nothing dead

Every sidebar page and tab was opened on a test company and searched for made-up figures, fixed values and buttons that do nothing.

| Area | Before | Now |
|---|---|---|
| Notification bell | Always "all caught up" | Real notifications, mark all read, open the record |
| Audit log | Filters on part of the list, raw data in details | Filters, pages and CSV from the server; details in plain words, with people's names |
| Report settings | Changed nothing, with a sample report | Changes the reports in All reports and Custom reports; preview uses the company's own figures |
| Invoice design | Logo and colour stayed on one device | Saved on the server and printed on invoices, statements and purchase orders. Logo: JPEG, up to 100 KB; other pictures are converted |
| Invoice title | PDF said "Tax invoice" | "Invoice", so it isn't taken for an RRA receipt. A company can change it |
| Review and send | Ignored the address typed | Sends to it |
| Reconcile, Budgets | Example screens in front of the real ones | Straight to the real list and form |
| Employees | Example branches, managers and banks; photo and documents buttons did nothing | Real choices; those two are removed |
| Projects | "Open invoices" added up paid ones too; billable time was shown as cost | Unpaid balance; labour cost per person, only for people who manage the team; unbilled shows only unbilled |
| Spreadsheets | Pretend sync page | Excel and CSV downloads |
| Email inbox, Wallet | Pages with nothing behind them | Removed; old links open Integrations |

**Checks:** `real-data-screens.test.ts` (8 tests), more in `design-screens.test.ts` and `dimensions-documents.test.ts`.

**Not available:** employee documents and photos, and importing a budget from a file.

## After the merge

| Fault | Fix |
|---|---|
| GitHub's backend check failed on every run, and a daily backup would be marked failed, when the PostgreSQL tools are newer than the server | `backup.service.ts` accepts only that one harmless restore error |
| High-severity warning in the Excel package's zip library | Newer `unzipper` and `uuid` through `overrides`; `semver` updated |
| Scheduled reports went on after their owner was removed, switched off or given a smaller role | They stop, waiting emails are cancelled and a notification says so |
| From midnight to 2 am in Rwanda, today's date was refused as "in the future", so nothing could post early on 1 January | `lib/business-day.ts` |

**Checks:** `after-merge.test.ts` (7 tests; 5 failed before the fixes).

## Before customers use it

1. **Before 1 January:** each company must create its 2027 year (one click on the dashboard).
2. Confirm VAT and withholding tax rules, and receipts for invoices made here, with RRA. Do not sell this to accounting-only VAT businesses as complete until then.
3. Server settings: `FIELD_ENCRYPTION_KEY`, email, `ACCOUNTING_WEB_URL`, and `ANTHROPIC_API_KEY` if AI is wanted.
4. A Paypack merchant account, for one small real payment.
5. A sample QuickBooks export.
6. A native reader for the Kinyarwanda. Older pages and forms are still English only.
7. Any real company that voided a foreign-currency bill should check it (see phase 3).

## Needed from the ERP (separate repository)

1. Undelivered events are given up on after 8 tries, with no screen to resend them.
2. Cancelled and corrected sales, and expenses, are not sent.
3. RRA purchases and imports send no supplier bill.
4. Sales lack customer name, tax category and RRA receipt number. Production has no accounting rule.
5. RRA receipts for invoices made here, issued through the ERP. Confirm the method with RRA first.
6. Allow the accounting site's address (CORS), so sign-up works.
7. Security: `verify-account` finds a user by the 6-digit code alone, and the code comes from `Math.random`. Sign-up and resend reveal whether an email exists.
8. Don't show POS setup to accounting-only businesses. Creating a business fails if the "Free Trial" plan is missing.

## How to run the live test

Use a throwaway database, never `.env`: export `DATABASE_URL`, `JWT_SECRET` and `MAIL_TRANSPORT=json` first, then start the backend on 4600 and the frontend with `VITE_ERP_API_URL` pointing at a local address. Sign in by opening the web app with `#access_token=<token signed with the same JWT_SECRET>`.

## Last full run

29 December 2026, after the merge fixes: backend 572 of 572, domain 109 of 109, type checks and frontend build clean, audit scenarios 80 pass and 0 fail. The money check matches for FIFO, average cost and no stock (`own-stock.test.ts`, `money-check.test.ts`). All 182 fixed page addresses opened at 375, 768 and 1440 px with no error and no sideways scroll, using a stand-in for the ERP. Buttons on all 141 menu pages and tabs were clicked, except ones that save, send or delete.

In an earlier run with the clock moved to 5 January 2027, 419 of 430 passed. Seven were in `wave-c-closing.test.ts`, now fixed and passing on both dates. The other four (`wave-d-platform`, `quickbooks-gaps-2`) compare the app's clock with database timestamps, which that simulation leaves at the real time. After 1 January, confirm all pass.

## Next step

Review, then commit and open pull requests when asked. After that, the ERP list above.
