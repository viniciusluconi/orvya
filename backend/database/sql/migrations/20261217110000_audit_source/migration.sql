-- Histórico de cada campo: a auditoria guarda por onde veio a alteração (pessoa, Captain, monitoramento, importação ou
-- sistema) e o histórico de um registro é lido pelo registro, do mais novo para o mais antigo.
ALTER TABLE "AuditLog" ADD COLUMN "source" TEXT;
CREATE INDEX "AuditLog_entity_entityId_createdAt_idx" ON "AuditLog"("entity", "entityId", "createdAt");
