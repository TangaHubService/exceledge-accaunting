-- Billable time: who did the work (employee or contractor), the service, start and end times, and the invoice that
-- charged it; invoice lines remember the time or cost they charge; per-customer hourly rates. Additive only.
ALTER TABLE "time_activities" ADD COLUMN "supplierId" TEXT;
ALTER TABLE "time_activities" ADD COLUMN "itemId" TEXT;
ALTER TABLE "time_activities" ADD COLUMN "startTime" TEXT;
ALTER TABLE "time_activities" ADD COLUMN "endTime" TEXT;
ALTER TABLE "time_activities" ADD COLUMN "breakMinutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "time_activities" ADD COLUMN "billedInvoiceId" TEXT;
CREATE INDEX "time_activities_companyId_customerId_idx" ON "time_activities"("companyId", "customerId");
CREATE INDEX "time_activities_billedInvoiceId_idx" ON "time_activities"("billedInvoiceId");

ALTER TABLE "ar_invoice_lines" ADD COLUMN "timeActivityId" TEXT;
ALTER TABLE "ar_invoice_lines" ADD COLUMN "billableLineId" TEXT;

CREATE TABLE "customer_billing_rates" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "hourlyRate" DECIMAL(18,4) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "customer_billing_rates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "customer_billing_rates_companyId_customerId_itemId_key" ON "customer_billing_rates"("companyId", "customerId", "itemId");
ALTER TABLE "customer_billing_rates" ADD CONSTRAINT "customer_billing_rates_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
