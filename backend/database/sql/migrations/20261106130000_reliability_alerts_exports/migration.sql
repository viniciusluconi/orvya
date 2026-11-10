BEGIN;

ALTER TABLE "Activity" ADD COLUMN "alertAt" TIMESTAMP(3);
ALTER TABLE "TenantExport" ADD COLUMN "heartbeatAt" TIMESTAMP(3);

-- Sem BYPASSRLS o proprietário só enxergaria linhas pela política; a atualização precisa alcançar
-- todos os escritórios. A política continua valendo para o papel da aplicação.
ALTER TABLE "Activity" NO FORCE ROW LEVEL SECURITY;

-- Mesma fórmula de computeAlertAt (activity-utils.ts). Colunas sem fuso guardam UTC; 8h em SP = 11h UTC.
-- Inclui concluídas e excluídas: reabrir ou restaurar deve encontrar o instante já calculado.
UPDATE "Activity"
SET "alertAt" = COALESCE("startAt", "dueDate"::timestamp + INTERVAL '11 hours')
  - "alertAmount" * (CASE WHEN "alertUnit" = 'HOURS' THEN INTERVAL '1 hour' ELSE INTERVAL '1 day' END)
WHERE "alertAmount" IS NOT NULL AND ("startAt" IS NOT NULL OR "dueDate" IS NOT NULL);

ALTER TABLE "Activity" FORCE ROW LEVEL SECURITY;

-- Só alertas pendentes de atividades abertas. As linhas com "alertAt" nulo ficam no mesmo índice para a
-- reconciliação do job (escritas por código anterior durante o deploy).
CREATE INDEX "Activity_pending_alert_idx" ON "Activity" ("alertAt", "id")
  WHERE "alertSentAt" IS NULL AND "alertAmount" IS NOT NULL AND "deletedAt" IS NULL AND "status" = 'OPEN';

COMMIT;
