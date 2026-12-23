-- Captura do DJEN: o que a publicação guarda além do texto.
-- Aviso: a captura põe a publicação na fila ("alertPending") com quem deve saber dela ("alertUserIds"), no mesmo commit da
-- gravação; a entrega registra quem já foi avisado ("alertedUserIds"). As anteriores ficam com a lista nula: sem novo aviso.
-- Cancelamento: data e motivo informados pelo DJEN depois da captura.
-- Origem: órgão que expediu e endereço do documento oficial, para as comunicações publicadas sem o texto.
ALTER TABLE "Publication"
  ADD COLUMN "alertPending" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "alertUserIds" TEXT[],
  ADD COLUMN "alertedUserIds" TEXT[],
  ADD COLUMN "canceledAt" TIMESTAMP(3),
  ADD COLUMN "cancelReason" TEXT,
  ADD COLUMN "courtUnit" TEXT,
  ADD COLUMN "sourceUrl" TEXT;
CREATE INDEX "Publication_alert_pending_idx" ON "Publication" ("tenantId") WHERE "alertPending";
