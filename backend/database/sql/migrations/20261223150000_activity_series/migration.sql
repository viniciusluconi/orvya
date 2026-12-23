-- Modelo da série recorrente à parte das ocorrências: a rotina lia e copiava sempre a primeira, e a série parava quando
-- ela era excluída ou mudava quando só ela era alterada. Os vínculos ficam sem chave estrangeira de propósito: a criação
-- de cada ocorrência confere o que ainda existe e a quem ela aparece.
CREATE TABLE "ActivitySeries" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "recurrenceRule" TEXT NOT NULL,
    "recurrenceUntil" TIMESTAMP(3),
    "startAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3),
    "dueDate" DATE,
    "lastAt" TIMESTAMP(3) NOT NULL,
    "responsibleId" TEXT,
    "responsibleTeamId" TEXT,
    "matterId" TEXT,
    "restrictedMatterId" TEXT,
    "consultationId" TEXT,
    "template" JSONB NOT NULL,
    "endings" JSONB NOT NULL DEFAULT '[]',
    "endedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ActivitySeries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ActivitySeries_tenantId_recurrenceUntil_idx" ON "ActivitySeries"("tenantId", "recurrenceUntil");
ALTER TABLE "Activity" ADD COLUMN "seriesId" TEXT;
CREATE INDEX "Activity_tenantId_seriesId_idx" ON "Activity"("tenantId", "seriesId");
