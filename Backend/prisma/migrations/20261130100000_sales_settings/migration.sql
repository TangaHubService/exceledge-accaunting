-- Sales settings: delivery, shipping, tags, progress invoicing, revenue recognition, price rules. Additive only.
ALTER TABLE "ar_invoices" ADD COLUMN "deliveryStatus" TEXT;
ALTER TABLE "ar_invoices" ADD COLUMN "shipTo" TEXT;
ALTER TABLE "ar_invoices" ADD COLUMN "shipVia" TEXT;
ALTER TABLE "ar_invoices" ADD COLUMN "shipDate" TIMESTAMP(3);
ALTER TABLE "ar_invoices" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ar_invoices" ADD COLUMN "estimateId" TEXT;
CREATE INDEX "ar_invoices_companyId_estimateId_idx" ON "ar_invoices"("companyId", "estimateId");

ALTER TABLE "ar_invoice_lines" ADD COLUMN "estimateLineId" TEXT;
ALTER TABLE "ar_invoice_lines" ADD COLUMN "estimateQuantity" DECIMAL(18,4);
ALTER TABLE "ar_invoice_lines" ADD COLUMN "recognitionMonths" INTEGER;
ALTER TABLE "ar_invoice_lines" ADD COLUMN "recognitionStart" TIMESTAMP(3);

ALTER TABLE "spread_schedules" ADD COLUMN "sourceDocumentType" TEXT;
ALTER TABLE "spread_schedules" ADD COLUMN "sourceDocumentId" TEXT;
CREATE INDEX "spread_schedules_companyId_sourceDocumentType_sourceDocumen_idx" ON "spread_schedules"("companyId", "sourceDocumentType", "sourceDocumentId");

CREATE TABLE "price_rules" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "customerId" TEXT,
    "itemId" TEXT,
    "percent" DECIMAL(9,4) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdByErpUserId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "price_rules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "price_rules_companyId_isActive_idx" ON "price_rules"("companyId", "isActive");
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
