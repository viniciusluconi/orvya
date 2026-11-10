ALTER TABLE "Tenant" ADD COLUMN "supportTrialExtensions" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "supportTrialDays" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AssistantConversation" ADD COLUMN "tenantId" TEXT, ADD COLUMN "ownerUserId" TEXT;
ALTER TABLE "AssistantConversation" ADD CONSTRAINT "AssistantConversation_owner_scope" CHECK (("tenantId" IS NULL) = ("ownerUserId" IS NULL));
CREATE INDEX "AssistantConversation_tenantId_ownerUserId_lastMessageAt_idx" ON "AssistantConversation"("tenantId", "ownerUserId", "lastMessageAt");
CREATE UNIQUE INDEX "AssistantConversation_tenantId_ownerUserId_key" ON "AssistantConversation"("tenantId", "ownerUserId");

CREATE TABLE "AssistantSupportOperation" (
  "id" TEXT PRIMARY KEY, "conversationId" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "action" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'AWAITING_CONFIRMATION', "payload" JSONB NOT NULL, "preview" JSONB NOT NULL,
  "result" JSONB, "summary" TEXT NOT NULL, "fingerprint" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
  "confirmedAt" TIMESTAMP(3), "executedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AssistantSupportOperation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AssistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AssistantSupportOperation_tenantId_createdAt_idx" ON "AssistantSupportOperation"("tenantId", "createdAt");
CREATE INDEX "AssistantSupportOperation_conversationId_status_idx" ON "AssistantSupportOperation"("conversationId", "status");
CREATE INDEX "AssistantSupportOperation_fingerprint_status_idx" ON "AssistantSupportOperation"("fingerprint", "status");

CREATE TABLE "AssistantSupportCase" (
  "id" TEXT PRIMARY KEY, "conversationId" TEXT NOT NULL, "tenantId" TEXT NOT NULL, "userId" TEXT NOT NULL,
  "kind" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'OPEN', "summary" TEXT NOT NULL, "proposal" TEXT NOT NULL,
  "evidence" JSONB NOT NULL, "resolution" TEXT, "fingerprint" TEXT NOT NULL, "occurrences" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AssistantSupportCase_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AssistantConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AssistantSupportCase_fingerprint_key" ON "AssistantSupportCase"("fingerprint");
CREATE INDEX "AssistantSupportCase_tenantId_status_idx" ON "AssistantSupportCase"("tenantId", "status");
CREATE INDEX "AssistantSupportCase_kind_status_updatedAt_idx" ON "AssistantSupportCase"("kind", "status", "updatedAt");

CREATE TABLE "AssistantReminderDelivery" (
  "id" TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL, "userId" TEXT NOT NULL, "eventKey" TEXT NOT NULL,
  "text" TEXT NOT NULL, "prompt" TEXT NOT NULL, "deliveries" INTEGER NOT NULL DEFAULT 1,
  "deliveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "dismissedAt" TIMESTAMP(3), "resolvedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "AssistantReminderDelivery_tenantId_userId_eventKey_key" ON "AssistantReminderDelivery"("tenantId", "userId", "eventKey");
CREATE INDEX "AssistantReminderDelivery_tenantId_userId_deliveredAt_idx" ON "AssistantReminderDelivery"("tenantId", "userId", "deliveredAt");

-- Client de runtime não acessa tabelas de plataforma, nem mesmo antes do próximo db:rls.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
    REVOKE ALL ON "AssistantSupportOperation", "AssistantSupportCase", "AssistantReminderDelivery" FROM orvya_app;
  END IF;
END $$;
