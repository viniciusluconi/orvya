-- Fase 1 do CRM: etiquetas, "de quem é a vez" no atendimento, aviso único por evento e download pelo Portal.

-- Etiquetas do escritório (nome e cor). O nome é único por escritório, sem diferenciar maiúsculas.
CREATE TABLE "Tag" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Tag_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Tag_tenantId_name_idx" ON "Tag"("tenantId", "name");
CREATE UNIQUE INDEX "Tag_tenantId_lower_name_key" ON "Tag"("tenantId", lower("name"));

-- Etiquetas aplicadas: lista de ids no próprio registro, com índice GIN para o filtro das listas.
ALTER TABLE "Contact" ADD COLUMN "tagIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Matter" ADD COLUMN "tagIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Consultation" ADD COLUMN "tagIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
CREATE INDEX "Contact_tagIds_idx" ON "Contact" USING GIN ("tagIds");
CREATE INDEX "Matter_tagIds_idx" ON "Matter" USING GIN ("tagIds");
CREATE INDEX "Consultation_tagIds_idx" ON "Consultation" USING GIN ("tagIds");

-- De quem é a vez no atendimento ativo.
ALTER TABLE "Consultation" ADD COLUMN "waitingOn" TEXT;
ALTER TABLE "Consultation" ADD COLUMN "waitingSince" TIMESTAMP(3);
ALTER TABLE "Consultation" ADD COLUMN "waitingAlertedAt" TIMESTAMP(3);
CREATE INDEX "Consultation_tenantId_waitingOn_idx" ON "Consultation"("tenantId", "waitingOn");
ALTER TABLE "Tenant" ADD COLUMN "consultationWaitDays" INTEGER NOT NULL DEFAULT 3;

-- Aviso único por evento (cliente visualizou boleto, envelope ou documento).
ALTER TABLE "Alert" ADD COLUMN "dedupeKey" TEXT;
CREATE UNIQUE INDEX "Alert_tenantId_userId_dedupeKey_key" ON "Alert"("tenantId", "userId", "dedupeKey");

-- Último download do documento pelo Portal do Cliente.
ALTER TABLE "Document" ADD COLUMN "clientDownloadedAt" TIMESTAMP(3);
