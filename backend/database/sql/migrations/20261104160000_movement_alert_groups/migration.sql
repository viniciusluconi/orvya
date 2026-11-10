ALTER TABLE "Alert" ADD COLUMN "movementGroupKey" TEXT;

DROP INDEX "Alert_tenantId_userId_movementMatterId_key";
CREATE INDEX "Alert_tenantId_userId_movementMatterId_idx"
  ON "Alert"("tenantId", "userId", "movementMatterId");
CREATE UNIQUE INDEX "Alert_tenantId_userId_movementGroupKey_key"
  ON "Alert"("tenantId", "userId", "movementGroupKey");

-- As linhas antigas ficam sem chave para serem separadas pelo AlertsService no boot,
-- usando o mesmo detector de audiências da aplicação e preservando leitura/destaque.
