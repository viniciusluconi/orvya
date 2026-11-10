ALTER TABLE "LawsuitMonitor"
  ADD COLUMN "searchGroupId" TEXT,
  ADD COLUMN "providerSearchId" TEXT,
  ADD COLUMN "searchAttempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "startedAt" TIMESTAMP(3),
  ADD COLUMN "finishedAt" TIMESTAMP(3),
  ADD COLUMN "errorCode" TEXT,
  ADD COLUMN "errorMessage" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "LawsuitMonitor_status_updatedAt_idx" ON "LawsuitMonitor"("status", "updatedAt");
