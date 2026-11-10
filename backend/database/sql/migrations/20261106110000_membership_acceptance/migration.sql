-- Aceite do convite e nome informado por quem convidou. Colunas nulas: compatível com o código anterior.
ALTER TABLE "Membership" ADD COLUMN "inviteName" TEXT;
ALTER TABLE "Membership" ADD COLUMN "acceptedAt" TIMESTAMP(3);

-- O proprietário que executa migrations pode não ter BYPASSRLS; sem isto, as tabelas com
-- FORCE ROW LEVEL SECURITY apareceriam vazias e o preenchimento não faria nada, sem erro.
ALTER TABLE "Membership" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" NO FORCE ROW LEVEL SECURITY;

-- Vínculos ativos ficam aceitos. Inativos só com evidência de que o vínculo foi usado ou
-- nasceu sem convite; os demais são convites cancelados e voltam a exigir o aceite.
UPDATE "Membership" m SET "acceptedAt" = m."createdAt"
WHERE m."status" = 'ACTIVE'
   OR (m."status" = 'INACTIVE' AND (
     m."invitedById" IS NULL
     OR EXISTS (SELECT 1 FROM "AuditLog" a WHERE a."action" = 'membership.invite.accepted' AND a."entityId" = m."id")
     OR EXISTS (SELECT 1 FROM "Session" s WHERE s."tenantId" = m."tenantId" AND s."userId" = m."userId" AND s."impersonatedBy" IS NULL)
   ));

-- O UPDATE enfileira os gatilhos de restrição adiados de Membership (rls.sql); sem dispará-los aqui,
-- o ALTER TABLE abaixo falha com "pending trigger events" em qualquer banco com vínculos existentes.
SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE "Membership" FORCE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
