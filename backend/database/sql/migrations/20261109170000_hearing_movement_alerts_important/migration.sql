-- Avisos individuais só existem para andamentos com audiência detectada; os novos já nascem importantes.
-- Sem BYPASSRLS o proprietário veria a tabela vazia e nenhum aviso existente seria marcado.
ALTER TABLE "Alert" NO FORCE ROW LEVEL SECURITY;
UPDATE "Alert" SET "important" = true WHERE "movementGroupKey" LIKE 'movement:%' AND NOT "important";
ALTER TABLE "Alert" FORCE ROW LEVEL SECURITY;
