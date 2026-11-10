-- Ciclo de mensagens automáticas por inatividade. Conversas existentes não entram no ciclo (nudgeDueAt nulo).
ALTER TABLE "AssistantConversation" ADD COLUMN "nudgeStage" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AssistantConversation" ADD COLUMN "nudgeDueAt" TIMESTAMP(3);
CREATE INDEX "AssistantConversation_nudgeDueAt_idx" ON "AssistantConversation"("nudgeDueAt");
