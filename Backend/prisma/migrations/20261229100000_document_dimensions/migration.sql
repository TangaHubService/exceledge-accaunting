-- Class and project per line, location per document, and labour cost for project reports. Additive only.
ALTER TABLE "ar_invoice_lines" ADD COLUMN "costCentre" TEXT, ADD COLUMN "project" TEXT;
ALTER TABLE "ap_bill_lines" ADD COLUMN "costCentre" TEXT, ADD COLUMN "project" TEXT;
ALTER TABLE "commercial_document_lines" ADD COLUMN "costCentre" TEXT, ADD COLUMN "project" TEXT;

ALTER TABLE "ar_invoices" ADD COLUMN "branchId" TEXT;
ALTER TABLE "ap_bills" ADD COLUMN "branchId" TEXT;
ALTER TABLE "ar_credit_notes" ADD COLUMN "branchId" TEXT;
ALTER TABLE "ap_credit_notes" ADD COLUMN "branchId" TEXT;
ALTER TABLE "expenses" ADD COLUMN "branchId" TEXT;
ALTER TABLE "bank_transactions" ADD COLUMN "branchId" TEXT;
ALTER TABLE "commercial_documents" ADD COLUMN "branchId" TEXT;

ALTER TABLE "employees" ADD COLUMN "hourlyCost" DECIMAL(18,4);
ALTER TABLE "time_activities" ADD COLUMN "costRate" DECIMAL(18,4);

-- Profit by class, location or project reads the ledger by date and tag.
CREATE INDEX "gl_entries_companyId_costCentre_transactionDate_idx" ON "gl_entries"("companyId", "costCentre", "transactionDate");
CREATE INDEX "gl_entries_companyId_project_transactionDate_idx" ON "gl_entries"("companyId", "project", "transactionDate");
CREATE INDEX "gl_entries_companyId_branchId_transactionDate_idx" ON "gl_entries"("companyId", "branchId", "transactionDate");
