-- Lists behind the new menu: remember which invoices were made as sales receipts, and index what the lists sort by.
-- Additive only. Older sales receipts are known only where a project link recorded them as one.
ALTER TABLE "ar_invoices" ADD COLUMN "isSalesReceipt" BOOLEAN NOT NULL DEFAULT false;
UPDATE "ar_invoices" i SET "isSalesReceipt" = true FROM "project_links" l
  WHERE l."companyId" = i."companyId" AND l."sourceId" = i."id" AND l."kind" = 'sales-receipt';
CREATE INDEX "ar_invoices_companyId_isSalesReceipt_invoiceDate_idx" ON "ar_invoices"("companyId", "isSalesReceipt", "invoiceDate");
CREATE INDEX "ar_receipts_companyId_receiptDate_idx" ON "ar_receipts"("companyId", "receiptDate");
