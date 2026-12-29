-- Reports emailed on a schedule.
CREATE TABLE "report_schedules" (
  "id" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "report" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "period" TEXT NOT NULL,
  "format" TEXT NOT NULL,
  "recipients" TEXT NOT NULL,
  "message" TEXT,
  "interval" TEXT NOT NULL,
  "every" INTEGER NOT NULL DEFAULT 1,
  "startDate" TIMESTAMP(3) NOT NULL,
  "occurrences" INTEGER NOT NULL DEFAULT 0,
  "nextDate" TIMESTAMP(3),
  "previousDate" TIMESTAMP(3),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdByErpUserId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "report_schedules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "report_schedules_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "report_schedules_companyId_nextDate_idx" ON "report_schedules"("companyId", "nextDate");
