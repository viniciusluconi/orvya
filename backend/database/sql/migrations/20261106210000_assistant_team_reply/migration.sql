-- Resposta da equipe na conversa do site: situação em que a IA fica pausada e controle do aviso por e-mail.
ALTER TYPE "AssistantConversationStatus" ADD VALUE IF NOT EXISTS 'TEAM' BEFORE 'CLOSED';

ALTER TABLE "AssistantConversation"
  ADD COLUMN "visitorSeenAt" TIMESTAMP(3),
  ADD COLUMN "teamEmailDueAt" TIMESTAMP(3),
  ADD COLUMN "teamEmailedAt" TIMESTAMP(3);

CREATE INDEX "AssistantConversation_teamEmailDueAt_idx" ON "AssistantConversation"("teamEmailDueAt");
