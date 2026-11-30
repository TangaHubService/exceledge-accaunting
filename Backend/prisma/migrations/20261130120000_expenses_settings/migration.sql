-- Expenses settings: bill tags, costs by customer and billable expenses. Additive only.
ALTER TABLE "ap_bills" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ap_bill_lines" ADD COLUMN "customerId" TEXT;
ALTER TABLE "ap_bill_lines" ADD COLUMN "billable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ap_bill_lines" ADD COLUMN "billedInvoiceId" TEXT;
CREATE INDEX "ap_bill_lines_customerId_idx" ON "ap_bill_lines"("customerId");
CREATE INDEX "ap_bill_lines_billedInvoiceId_idx" ON "ap_bill_lines"("billedInvoiceId");
