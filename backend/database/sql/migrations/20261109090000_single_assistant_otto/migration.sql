BEGIN;

-- Preserve o histórico; conversas que aguardavam pessoas voltam a ser atendidas pela IA.
UPDATE "AssistantConversation" SET status = 'ACTIVE' WHERE status IN ('HANDOFF', 'TEAM');
ALTER TABLE "AssistantConversation" ALTER COLUMN status DROP DEFAULT;
ALTER TYPE "AssistantConversationStatus" RENAME TO "AssistantConversationStatus_old";
CREATE TYPE "AssistantConversationStatus" AS ENUM ('ACTIVE', 'CLOSED');
ALTER TABLE "AssistantConversation" ALTER COLUMN status TYPE "AssistantConversationStatus" USING status::text::"AssistantConversationStatus";
ALTER TABLE "AssistantConversation" ALTER COLUMN status SET DEFAULT 'ACTIVE';
DROP TYPE "AssistantConversationStatus_old";
ALTER TABLE "AssistantConversation" DROP COLUMN "currentAgent", DROP COLUMN "visitorSeenAt", DROP COLUMN "teamEmailDueAt", DROP COLUMN "teamEmailedAt";

-- Não atribua ao Otto respostas de agentes anteriores ou de pessoas.
UPDATE "AssistantMessage" m SET role = CASE WHEN m.metadata->>'kind' = 'team' THEN 'ASSISTANT'::"AssistantMessageRole" ELSE role END,
  metadata = (COALESCE(m.metadata, '{}'::jsonb) - 'agent' - 'from' - 'to' - 'kind') ||
  jsonb_build_object('authorLabel', CASE WHEN m.metadata->>'kind' = 'team' THEN 'Atendimento anterior'
    ELSE COALESCE((SELECT value->'team'->(m.metadata->>'agent')->>'name' FROM "GlobalSetting" WHERE key = 'assistant.config'),
      CASE m.metadata->>'agent' WHEN 'RECEPTION' THEN 'Clara' WHEN 'SALES' THEN 'Rafael' WHEN 'SUPPORT' THEN 'Beatriz' WHEN 'BILLING' THEN 'Thiago' WHEN 'ONBOARDING' THEN 'Marina' ELSE 'Assistente anterior' END) END)
WHERE m.role = 'ASSISTANT' OR m.metadata ? 'agent' OR m.metadata ? 'kind';

UPDATE "AssistantActionRequest" SET status = 'EXPIRED', "resultCode" = 'RETIRED', "decidedAt" = CURRENT_TIMESTAMP,
  "decisionNote" = 'Fluxo de atendimento humano removido; a conversa continua com Otto.'
WHERE action = 'HUMAN_HANDOFF' AND status = 'PENDING';

-- Uma instalação antiga adota a identidade do Otto. Modelo, credenciais, limites e políticas de ações são preservados.
UPDATE "GlobalSetting" SET value = (value - 'team' - 'greeting' - 'name' - 'offlineMessage') ||
  jsonb_build_object('name', 'Otto', 'offlineMessage', 'O atendimento automático está indisponível no momento. Tente novamente em instantes.',
    'actions', COALESCE(value->'actions', '{}'::jsonb) - 'HUMAN_HANDOFF'), "updatedAt" = CURRENT_TIMESTAMP
WHERE key = 'assistant.config';
DELETE FROM "GlobalSetting" WHERE key = 'assistant.team.photos';

-- Nada da fila antiga de atendimento deve ser enviado após a mudança.
UPDATE "OutboundMessage" SET status = 'CANCELED', "error" = 'Fluxo de atendimento humano descontinuado'
WHERE template IN ('assistant.handoff', 'assistant.team-message', 'assistant.team-reply') AND status IN ('QUEUED', 'FAILED', 'SENDING');

COMMIT;
