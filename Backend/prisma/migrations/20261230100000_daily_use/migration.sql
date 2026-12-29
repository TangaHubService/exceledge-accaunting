-- Recurring invoices can be emailed as they are created.
ALTER TABLE "recurring_templates" ADD COLUMN "autoSend" BOOLEAN NOT NULL DEFAULT false;

-- When the customer opened the invoice link, for the "viewed" status.
ALTER TABLE "ar_invoices" ADD COLUMN "firstViewedAt" TIMESTAMP(3), ADD COLUMN "lastViewedAt" TIMESTAMP(3), ADD COLUMN "viewCount" INTEGER NOT NULL DEFAULT 0;

-- Money received but not yet taken to the bank, and the deposit that banked it.
ALTER TABLE "ar_receipts" ADD COLUMN "heldForDeposit" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "depositTransactionId" TEXT;
CREATE INDEX "ar_receipts_companyId_heldForDeposit_depositTransactionId_idx" ON "ar_receipts"("companyId", "heldForDeposit", "depositTransactionId");

-- Emails to customers and report readers, sent in the background with retries.
CREATE TABLE "outbound_emails" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "recipients" TEXT,
  "options" JSONB,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastError" TEXT,
  "sentAt" TIMESTAMP(3),
  "createdByErpUserId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "outbound_emails_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "outbound_emails_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "outbound_emails_status_nextAttemptAt_idx" ON "outbound_emails"("status", "nextAttemptAt");
CREATE INDEX "outbound_emails_companyId_createdAt_idx" ON "outbound_emails"("companyId", "createdAt");
