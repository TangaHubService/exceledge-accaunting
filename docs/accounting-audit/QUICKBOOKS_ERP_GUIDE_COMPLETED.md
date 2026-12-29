# How QuickBooks works: ERP comparison guide

28 Dec 2026 · @Niyonkuru Bertin

QuickBooks Online is a double-entry accounting system with sales, purchasing, banking and stock built around one ledger. The feature checklist below shows where our ERP stands against it.

## Result

**We are not ahead of QuickBooks overall yet, but we can be for Rwandan businesses.** Of 49 QuickBooks features, 31 are done, 18 are partial and none is missing. For EBM, 10 of 13 requirements are done and 3 are partial, all in the ERP. The most serious problem is gap 1: transactions from the ERP can be lost before they reach the books.

"Our ERP" here means two systems: the Excel Edge ERP (POS, stock, payroll, EBM) and the accounting app, called "the books" below.

| Area | Done | Partial | Missing |
| --- | --- | --- | --- |
| Accounting | 5 | 3 | 0 |
| Sales | 6 | 3 | 0 |
| Purchases | 3 | 3 | 0 |
| Stock | 4 | 2 | 0 |
| Banking | 4 | 1 | 0 |
| Reports | 4 | 3 | 0 |
| Control and platform | 5 | 3 | 0 |
| API | 2 | 3 | 3 |
| Rwanda: EBM and VSDC | 10 | 3 | 0 |

### Head to head

| Area | Who is ahead today | Why |
| --- | --- | --- |
| RRA receipts (EBM) | **Us** | Built into the ERP. No QuickBooks connector was found. RRA certification is still to be completed |
| Rwandan payroll | **Us** | PAYE, RSSB, maternity and CBHI are calculated and posted. Intuit staff list [four payroll countries](https://quickbooks.intuit.com/learn-support/en-us/other-questions/hi-can-you-please-let-me-know-the-localizations-countries-where/00/959927), without Rwanda |
| Shop, stock and books together | **Us, once gaps 1 to 4 are fixed** | The ERP has its own POS, in Kinyarwanda, French, Swahili and English. Today the link loses data |
| Approvals and fixed assets | **Us on price level** | Included here; QuickBooks keeps workflow rules and [fixed assets](https://quickbooks.intuit.com/learn-support/en-ca/help-article/fixed-assets/add-manage-fixed-assets-quickbooks-online-advanced/L19788yU0_US_en_US) for its Advanced plan |
| Core accounting, bills and reconciliation | Level | Both do the daily work |
| Sales invoicing | QuickBooks | Recurring invoices are emailed, invoices show "viewed", customers can pay online in some countries |
| Reports | QuickBooks | Scheduled emails and full drill-down |
| Receipt capture and mobile app | QuickBooks | Reads expense receipts; has its own phone app |
| AI help | QuickBooks | [AI agents](https://quickbooks.intuit.com/global/resources/accountants/quickbooks-ai-agents-accountants) for bookkeeping; we have none |
| API and connected apps | QuickBooks | Outside apps can write data; ours is read-only |
| Live bank feeds | QuickBooks, where the bank is supported | No evidence was found that Rwandan banks are; file upload would then be level |

### Plan to win

1. **Make the books trustworthy:** fix gaps 1 to 4, then test both systems connected.
2. **Finish the Rwanda advantage:** gaps 5 and 6, then RRA certification.
3. **Close the daily-use gaps:** gaps 7 and 8.
4. **Then go further:** mobile money statement matching and collection, expense receipt reading, a Kinyarwanda and French accounting app, and import from QuickBooks.

Leave a large API marketplace and a separate phone app for later. They cost a lot and are unlikely to decide a first sale in Rwanda; confirm that with real customers.

### Gaps to fix, most serious first

1. **ERP events can be lost.** The ERP gives up after 8 tries, about 30 to 40 minutes, and has no screen to see or resend them. In the local ERP database, 633 of 756 events were given up on, including 182 of 220 sales. The same loss happens for sales made before anyone first opens the accounting app. Production has not been checked.
2. **Cancelled and corrected ERP sales stay in the books.** A cancelled sale keeps its income, VAT and cash or receivable; only the stock return arrives. A corrected sale is counted twice, because the replacement is sent but the original is not reversed. Until this is fixed, use Refund, which does reach the books. Code: `cancelSale` and `correctSale` in the ERP's `sales.controller.ts`.
3. **ERP expenses never reach the books.** The books can receive them (`EXPENSE_APPROVED`), but the ERP never sends that event. Profit is overstated by any expense entered only in the ERP.
4. **Purchases confirmed from RRA, and imports, arrive as stock only.** No supplier bill or input VAT is created, so what the business owes and the VAT it can claim are too low until someone types the bill.
5. **ERP sales arrive without customer name, tax category or RRA receipt number.** Customers show as "ERP Customer 12", and exempt and zero-rated sales are missing from those sections of the VAT return.
6. **Invoices typed in the books get no EBM receipt.** Decide with RRA and the ERP team whether to issue them through the ERP. Until then, make taxable sales in the ERP.
7. **Stock gaps:** a purchase order for stock cannot be received in parts, and production movements have no accounting rule, so they fail to post.
8. **Smaller gaps:** recurring invoices are not emailed, reports cannot be scheduled, recurring journals have no screen, bank deposits do not group payments, and journals do not open their source document.

### How this was checked

Checked on 28 December 2026 by reading the code of both systems (accounting app `c77a860`, ERP `447aa83`) and running tests on throwaway databases. Projects, time and expense settings were rechecked on 29 December on branch `feat/quickbooks-parity-phase-1`, which is not on `main` yet.

| Test | Result |
| --- | --- |
| Accounting app: audit scenarios | 80 passed, 0 failed |
| Accounting app: backend tests | 405 passed, 5 failed. The 5 use fixed dates that have now passed; their three files pass in full with the clock set to 25 November |
| Accounting app: accounting rules tests | 109 passed, 0 failed |
| Accounting app: website build | Succeeds |
| ERP: 17 fiscal, payroll and accounting-link test files | 368 passed, 0 failed, 1 skipped |

Not checked: clicking through the screens, a live VSDC or RRA sandbox, real email delivery, and production settings. EBM rows marked Done mean the code and its tests are in place, not that RRA has accepted them. The current versions of the two systems have not been tested connected. The event counts in gap 1 come from the local ERP database; the other gaps were found by reading the code and have not been reproduced with real transactions.

## Plans

Plus is the fair plan to compare with an ERP, because it is the first one with stock and purchase orders. Features vary by country; this table uses Intuit’s [South Africa](https://quickbooks.intuit.com/za/online-compare/) and [global](https://quickbooks.intuit.com/learn-support/en-global/help-article/stock-management/upgrade-downgrade-quickbooks-online-subscription/L7LN5zzbs_ROW_en) pages.

| Plan | Users | What it adds |
| --- | --- | --- |
| Simple Start | 1 | Invoices, expenses, bank feeds, reports, up to 250 accounts |
| Essentials | 3 | Supplier bills, multi-currency, recurring transactions, basic permissions |
| Plus | 5 | Stock, purchase orders, sales orders, projects, up to 40 classes and locations |
| Advanced | 25 | Custom permissions, workflow automation, custom reports, backup and restore, unlimited accounts |

Each plan also gives access to an outside accountant.

## Accounting engine

Every form a user saves posts a balanced journal entry automatically, so users never need to write debits and credits for daily work. Every report is then calculated from those postings.

| Transaction | Debit | Credit | Changes stock? |
| --- | --- | --- | --- |
| Estimate or quote | Nothing | Nothing | No |
| Purchase order | Nothing | Nothing | No, shows as on order |
| Invoice (credit sale) | Accounts receivable | Sales income, VAT payable | Yes, out |
| Sales receipt (cash sale) | Bank or undeposited funds | Sales income, VAT payable | Yes, out |
| Cost side of a stock sale | Cost of goods sold | Inventory asset | Same movement as the sale |
| Customer payment | Bank or undeposited funds | Accounts receivable | No |
| Bank deposit | Bank | Undeposited funds | No |
| Credit note | Sales income, VAT payable | Accounts receivable | Yes, back in, if stock items are listed |
| Bill (credit purchase) | Inventory asset or expense, input VAT | Accounts payable | Yes, in |
| Expense or cheque (paid now) | Inventory asset or expense, input VAT | Bank or credit card | Yes, in, if stock items are listed |
| Bill payment | Accounts payable | Bank or credit card | No |
| Stock count, shortage | Inventory shrinkage | Inventory asset | Yes, out |
| Transfer | Receiving account | Sending account | No |
| Journal entry | Chosen by the user | Chosen by the user | No |

Five rules hold this together:

- **Chart of accounts:** every account is an asset, liability, equity, income or expense, with a detail type under it.
- **Items carry accounts:** each product stores its income, inventory and cost of goods sold accounts, so the sale knows where to post.
- **Control accounts:** receivables and payables always equal the sum of open customer and supplier balances.
- **Accrual or cash:** the same data can be reported on either basis.
- **Closing date:** a locked period can require a password before anyone changes it, and the audit log keeps every edit.

## Core workflows

Five workflows cover most daily use. They have not been clicked through in our ERP yet.

### Sales: quote to cash

1. Create the customer with currency, payment terms and tax details.
2. Send an estimate. The customer accepts or rejects it.
3. Convert the estimate to an invoice, in full or in part.
4. Email the invoice. Its status moves through sent, viewed, partly paid, paid or overdue.
5. Send reminders for overdue invoices.
6. Receive the payment and apply it to one or more invoices.
7. Issue a credit note or refund for returns.
8. Group payments into a deposit that matches the bank statement.

### Purchases: order to payment

1. Create the supplier.
2. Send a purchase order.
3. Convert it to a bill when goods arrive, in full or in part.
4. Attach the supplier’s receipt.
5. Pay one or many bills, applying supplier credits.

### Stock

1. Create the item with SKU, price, cost, opening quantity and reorder point.
2. Bills and expenses add quantity and value.
3. Invoices and sales receipts remove quantity and post cost of goods sold.
4. Low stock triggers a reorder.
5. Count the stock and post an adjustment for differences.

### Banking

1. Connect the bank, or upload a statement file.
2. QuickBooks suggests a match or a category for each line.
3. The user accepts, corrects or excludes it.
4. Bank rules categorise repeat transactions.
5. Reconcile: enter the statement balance, tick off lines and finish when the difference is zero.

### Month end

1. Reconcile every bank, cash and card account.
2. Review aged receivables and payables.
3. Post adjustments such as depreciation and accruals.
4. Review the tax report and record the filing.
5. Check the profit and loss, balance sheet and trial balance.
6. Set the closing date.

## Feature checklist

**Done** means the feature works from start to finish and its numbers reach the reports. **Partial** means part of it is missing. "Books" is the accounting app.

### Accounting

| Feature | What QuickBooks does | Our ERP | What we found |
| --- | --- | --- | --- |
| Chart of accounts | Five account classes, sub-accounts, default template | Done | Books. Sub-accounts, default template, import, merge |
| Automatic posting | Every form creates a balanced entry | Partial | Every form in the books posts. ERP events can be lost, and cancelled sales, corrected sales and expenses are not sent (gaps 1 to 3) |
| Journal entries | Manual, recurring and reversing | Partial | Manual and reversing work. Recurring journals run on the server but no screen opens them; "Make recurring" on a journal only sends a reminder |
| Opening balances | Accounts, customers, suppliers and stock | Done | Books. Accounts, open invoices and bills by import; stock by snapshot from the ERP |
| Period lock | Closing date with a password | Done | Books. Lock date and period close controlled by permission and approval, not by a password |
| Multi-currency | Exchange gains and losses calculated; cannot be switched off later | Done | Books. Gains and losses calculated. Withholding tax on a foreign supplier payment is refused |
| Classes and locations | Profit by department or branch | Partial | Branch, cost centre and project reports work. An invoice typed in the books cannot carry a branch or cost centre |
| Budgets | Budget against actual | Done | Books. Budget against actual, with approval |

### Sales

| Feature | What QuickBooks does | Our ERP | What we found |
| --- | --- | --- | --- |
| Customer records | Terms, balance, history and statements | Partial | Terms, balance, history, statements and merge work. ERP customers arrive without their name (gap 5) |
| Estimates | Convert to an invoice in full or in part | Done | Books. Full conversion, or in parts by progress invoice |
| Invoices | Templates, email, status, due dates and attachments | Partial | Templates, email, due dates, attachments and corrections work. No "viewed" status, and invoices typed in the books get no EBM receipt (gap 6) |
| Cash sales | Sales receipt with no receivable | Done | POS sale in the ERP, sales receipt in the books |
| Payments | Partial payments, one payment across many invoices | Done | Books. Partial, and one payment across many invoices |
| Credit notes and refunds | Linked to the customer balance | Done | Both. VAT reversed, linked to the customer balance |
| Recurring invoices | Scheduled and sent automatically | Partial | Created and posted on schedule, but not emailed to the customer |
| Reminders | Overdue emails | Done | Books. Off by default; needs email set up on the server |
| Discounts and deposits | On the whole invoice | Done | Books. Discount is spread over the lines; deposit taken with the invoice |

### Purchases

| Feature | What QuickBooks does | Our ERP | What we found |
| --- | --- | --- | --- |
| Supplier records | Terms, balance and history | Done | Books. Terms, balance, history |
| Purchase orders | Partial receipt, convert to a bill | Partial | The ERP refuses partial receipt. The books allow it, but their order form cannot pick stock items (gap 7) |
| Bills | Due dates and payables | Done | Books. Due dates, approval, duplicate check. Scanned ERP bills arrive automatically; RRA purchases and imports do not (gap 4) |
| Bill payments | Batch payment, supplier credits applied | Done | Books. Many bills in one go, one payment per supplier; credits applied from the supplier page |
| Expenses | Paid immediately, by category | Partial | Works in the books. Expenses entered in the ERP never reach them (gap 3) |
| Receipt capture | Reads a photo and drafts the expense | Partial | The books store the photo; a person types the amounts. The ERP reads supplier invoices, not expense receipts |

### Stock

| Feature | What QuickBooks does | Our ERP | What we found |
| --- | --- | --- | --- |
| Item types | Stock, non-stock, service and bundle | Partial | Stock, non-stock and service. The ERP has recipes for production, but no bundle to sell. Production does not post to the books (gap 7) |
| Live quantity | On hand, on order, reorder point | Partial | On hand, reorder point and low-stock alert. On order appears only in the open purchase order report |
| Costing | FIFO or moving average, [fixed once chosen](https://quickbooks.intuit.com/learn-support/en-global/help-article/stock-management/fifo-used-inventory-cost-accounting/L1x3hkunE_ROW_en) | Done | FIFO or weighted average, fixed once the company is activated. A cost sent by the ERP is used first |
| Cost of goods sold | Posted on every sale | Done | Posted from ERP stock movements. Invoices typed in the books never move stock, by design |
| Adjustments | Quantity changes with a reason account | Done | Both. Quantity and value, with a reason account |
| Valuation report | Matches the balance sheet stock value | Done | Books. A daily check compares it with the ledger |

### Banking

| Feature | What QuickBooks does | Our ERP | What we found |
| --- | --- | --- | --- |
| Statement import | Bank feed or file upload | Done | File upload: CSV, OFX, QIF, CAMT.053. No live bank feed, no Excel |
| Matching | Suggests the matching invoice, bill or category | Done | Books. Suggestions and automatic matching |
| Bank rules | Categorise repeat lines | Done | Books. Rules can split a line |
| Reconciliation | Difference must reach zero; report saved | Done | Books. Must reach zero; review, approval and report saved |
| Transfers and deposits | Between accounts, grouped receipts | Partial | Transfers work. The deposit form does not list received payments to group; the total is typed by hand |

### Reports

| Feature | What QuickBooks does | Our ERP | What we found |
| --- | --- | --- | --- |
| Financial statements | Profit and loss, balance sheet, cash flow | Done | Books. Accrual; profit and loss also on a cash basis |
| Ledgers | Trial balance and general ledger | Done | Books |
| Ageing | Receivables and payables by days overdue | Done | Books. Equals the control account on any date |
| Sales and purchases | By customer, product and supplier | Done | Books. By customer, product and supplier. By product covers invoice lines in the books; ERP sales by product are in the ERP |
| Tax | VAT collected and paid for the period | Partial | VAT report built from the ledger; filing is recorded by hand. Exempt and zero-rated ERP sales are missing from their sections (gap 5) |
| Drill-down | Click a total to reach the source document | Partial | Statement to ledger to journal works. The journal names the source document but does not open it |
| Export and schedule | Excel, PDF, emailed on a schedule | Partial | CSV, Excel and PDF. Reports cannot be emailed on a schedule |

### Control and platform

| Feature | What QuickBooks does | Our ERP | What we found |
| --- | --- | --- | --- |
| Roles | Access by area; custom roles on Advanced | Done | Both. Custom roles included. In the books, users are not limited to their own branch |
| Audit log | Who changed what and when; cannot be edited | Done | Books. The database blocks edits and deletes |
| Approvals | Workflow rules on Advanced | Done | Books. Journals, bills, expenses, budgets, period close |
| Data import | Customers, suppliers, items and accounts from a spreadsheet | Done | Books. Customers, suppliers, items, accounts, open invoices and bills |
| Mobile app | Invoices, expenses and receipts | Partial | The ERP installs on a phone from the browser. The books are a website only |
| Projects and time | Cost, income and hours per project | Partial | Income, cost and hours per project. Billable time and costs go onto the customer's invoice once each. Hours are not costed into project profit |
| Payroll | Selected countries only | Done | ERP calculates PAYE, RSSB, maternity and CBHI, then posts to the books |
| Backup and restore | Built in on Advanced | Partial | Daily backup with a tested restore, once a backup folder is set on the server. Covers the whole server, not one company |

## API and integrations

QuickBooks Online offers a REST API that uses JSON, so other apps can read and write its records. The last two columns compare them with the accounting app. Figures come from [Zuplo’s developer guide](https://dev.to/zuplo/quickbooks-api-complete-developers-guide-2026-3l77), not from Intuit directly.

| Area | How QuickBooks does it | Our ERP | What we found |
| --- | --- | --- | --- |
| Sign-in | OAuth 2.0; access tokens last one hour and refresh tokens rotate | Partial | API keys with scopes and expiry; read-only. No OAuth |
| Tenancy | Each company has its own ID, used on every call | Done | Every query is limited to one company; a key belongs to one company |
| Rate limit | 500 requests a minute per company | Done | 120 a minute per key by default; 900 per signed-in caller |
| Batch | Up to 30 operations in one request | Missing | One operation per request |
| Edit conflicts | Every record carries a version number that catches outdated updates | Partial | Invoice corrections only |
| Webhooks | Send a signed notice; the app then fetches the record | Partial | Signed, retried up to 6 times, but only 3 events: failed posting, period closed, period reopened |
| Change feed | Returns everything changed in the last 30 days | Missing | None |
| Testing | Free sandbox company with sample data | Missing | No sandbox company |

## Rwanda: EBM and VSDC

This is where our ERP can beat QuickBooks. A web search on 28 December 2026 found RRA connectors for Odoo and Acumatica, but none for QuickBooks. These rows come from RRA’s [CIS for VSDC specification](https://www.rra.gov.rw/fileadmin/user_upload/20180328_tspe_cis_v4.pdf) (version 1.0, March 2018).

| Requirement | What RRA expects | Our ERP | What we found |
| --- | --- | --- | --- |
| VSDC first | No receipt prints until the VSDC replies | Partial | Sales stop when the VSDC is down. The ERP can still print a "NOT FISCALISED" slip before the VSDC replies |
| Receipt types | Normal, copy, training and proforma, each with its own number series | Done | ERP. Separate number series per branch and type |
| Receipt contents | TINs, items, tax by rate, payment method, MRC, VSDC ID, signatures and QR code | Done | ERP. Confirm the QR receipt-number field with RRA |
| Tax labels | Four rates: A, B, C and D | Done | ERP. A, B, C and D |
| Refunds | Negative amounts only, with a logged reason and recipient | Done | ERP. Negative amounts, reason code and recipient |
| Corrections | Cancel the original first, and only once | Partial | Cancelling works once and is sent to RRA, but the books keep the sale (gap 2). The correct-a-sale function has no screen |
| Reprints | Marked as a copy and not an official receipt | Done | ERP. Marked COPY and not an official receipt |
| Stock check | Goods cannot be sold beyond available stock; services are exempt | Done | ERP. Enforced whenever a VSDC device is set up; services exempt |
| X and Z reports | Running totals and a full-day close | Done | ERP |
| PLU report | Quantity, amount, tax and remaining stock per item | Done | ERP. Screen, PDF and Excel |
| Journal | Every normal sale and refund stored and sent to the VSDC | Partial | ERP stores the text of sales. It is sent to the VSDC only if a journal address is set on the server, and the journal list shows sales only |
| Auditor access | Settings, data and software version can be inspected | Done | ERP. Auditor page shows settings, counters and sync state; version at /api/version |
| Purchase code | Seller enters the business buyer’s code to issue the invoice | Done | ERP. The VSDC decides whether the code is valid |

The specification dates from 2018 and describes XML messages. Confirm the current message format in RRA’s latest VSDC API document before testing.

Nothing below is ready to send yet. Drafts of the brochure, warranty, address, user manual, installation guide and configuration manual are in the ERP's `docs/rra-certification` folder. The company details and signatures in them are still blank, and the RRA sandbox run has not been recorded. The three certificates were not found in the project.

To certify, [RRA asks](https://www.rra.gov.rw/en/about-ebm) for these by email to cis\_sdc\_certification@rra.gov.rw:

- [ ] Business registration certificate
- [ ] RSSB clearance certificate
- [ ] RRA tax clearance certificate
- [ ] Physical address
- [ ] Product brochure
- [ ] Product warranty statement
- [ ] User manual
- [ ] Installation guide
- [ ] Programming and configuration manual

## Sources

The accounting engine, the workflows and the checklist rows without a link describe general QuickBooks behaviour and were not checked page by page. Confirm any row that decides a big build in a QuickBooks trial account.

- [Intuit: plan comparison, South Africa](https://quickbooks.intuit.com/za/online-compare/)
- [Intuit: plan limits, global](https://quickbooks.intuit.com/learn-support/en-global/help-article/stock-management/upgrade-downgrade-quickbooks-online-subscription/L7LN5zzbs_ROW_en)
- [Intuit: stock costing methods](https://quickbooks.intuit.com/learn-support/en-global/help-article/stock-management/fifo-used-inventory-cost-accounting/L1x3hkunE_ROW_en)
- [Intuit community: payroll countries](https://quickbooks.intuit.com/learn-support/en-us/other-questions/hi-can-you-please-let-me-know-the-localizations-countries-where/00/959927) (undated staff reply)
- [Intuit: fixed assets in Advanced](https://quickbooks.intuit.com/learn-support/en-ca/help-article/fixed-assets/add-manage-fixed-assets-quickbooks-online-advanced/L19788yU0_US_en_US)
- [Intuit: AI agents](https://quickbooks.intuit.com/global/resources/accountants/quickbooks-ai-agents-accountants)
- [Zuplo: QuickBooks API guide](https://dev.to/zuplo/quickbooks-api-complete-developers-guide-2026-3l77)
- [RRA: CIS for VSDC specification](https://www.rra.gov.rw/fileadmin/user_upload/20180328_tspe_cis_v4.pdf)
- [RRA: About EBM](https://www.rra.gov.rw/en/about-ebm)
