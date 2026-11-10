-- Feedback (polegar para cima/baixo e aplicação pela badge) das sugestões de audiência dos andamentos.
-- O RLS e as referências compostas por escritório são aplicados em seguida por prisma/sql/rls.sql (db:rls).
CREATE TABLE "HearingSuggestionFeedback" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT,
    "movementId" TEXT,
    "alertId" TEXT,
    "vote" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "movementText" TEXT NOT NULL,
    "suggestion" JSONB NOT NULL,
    "appliedDate" TEXT,
    "appliedTime" TEXT,
    "activityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HearingSuggestionFeedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HearingSuggestionFeedback_vote_check" CHECK ("vote" IN ('UP', 'DOWN')),
    CONSTRAINT "HearingSuggestionFeedback_source_check" CHECK ("source" IN ('USER', 'APPLIED', 'APPLIED_CORRECTED'))
);

CREATE UNIQUE INDEX "HearingSuggestionFeedback_tenantId_userId_movementId_key" ON "HearingSuggestionFeedback"("tenantId", "userId", "movementId");
CREATE INDEX "HearingSuggestionFeedback_tenantId_rule_idx" ON "HearingSuggestionFeedback"("tenantId", "rule");
CREATE INDEX "HearingSuggestionFeedback_tenantId_movementId_idx" ON "HearingSuggestionFeedback"("tenantId", "movementId");
