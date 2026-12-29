-- What each import row became, so the same file can't be imported twice.
CREATE TABLE "imported_records" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "entityNumber" TEXT,
  "createdByErpUserId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "imported_records_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "imported_records_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "imported_records_companyId_type_sourceKey_key" ON "imported_records"("companyId", "type", "sourceKey");
