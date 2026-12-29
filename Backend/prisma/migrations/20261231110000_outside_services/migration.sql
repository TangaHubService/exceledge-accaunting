-- AlterTable
ALTER TABLE "receipt_inbox_items" ADD COLUMN     "readAt" TIMESTAMP(3),
ADD COLUMN     "reading" JSONB;

-- CreateTable
CREATE TABLE "payment_connections" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'PAYPACK',
    "clientId" TEXT NOT NULL,
    "clientSecret" TEXT NOT NULL,
    "webhookSecret" TEXT NOT NULL,
    "webhookToken" TEXT NOT NULL,
    "financialAccountId" TEXT NOT NULL,
    "createdByErpUserId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "online_payments" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "invoiceId" TEXT,
    "customerId" TEXT,
    "provider" TEXT NOT NULL,
    "reference" TEXT,
    "phone" TEXT NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "fee" DECIMAL(18,4),
    "currency" TEXT NOT NULL DEFAULT 'RWF',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "receiptId" TEXT,
    "lastError" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextCheckAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "online_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_requests" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "erpUserId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_connections_companyId_key" ON "payment_connections"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_connections_webhookToken_key" ON "payment_connections"("webhookToken");

-- CreateIndex
CREATE INDEX "online_payments_companyId_status_createdAt_idx" ON "online_payments"("companyId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "online_payments_invoiceId_createdAt_idx" ON "online_payments"("invoiceId", "createdAt");

-- CreateIndex
CREATE INDEX "online_payments_status_nextCheckAt_idx" ON "online_payments"("status", "nextCheckAt");

-- CreateIndex
CREATE UNIQUE INDEX "online_payments_provider_reference_key" ON "online_payments"("provider", "reference");

-- CreateIndex
CREATE INDEX "ai_requests_companyId_createdAt_idx" ON "ai_requests"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "payment_connections" ADD CONSTRAINT "payment_connections_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_payments" ADD CONSTRAINT "online_payments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

