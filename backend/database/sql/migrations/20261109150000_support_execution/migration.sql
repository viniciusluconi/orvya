ALTER TABLE "AssistantSupportOperation"
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "authorization" TEXT NOT NULL DEFAULT 'USER',
  ADD COLUMN "steps" JSONB,
  ADD COLUMN "followUpStatus" TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN "followUpChecks" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextCheckAt" TIMESTAMP(3),
  ADD COLUMN "verifiedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "AssistantSupportOperation_idempotencyKey_key" ON "AssistantSupportOperation"("idempotencyKey");
CREATE INDEX "AssistantSupportOperation_followUpStatus_nextCheckAt_idx" ON "AssistantSupportOperation"("followUpStatus", "nextCheckAt");
