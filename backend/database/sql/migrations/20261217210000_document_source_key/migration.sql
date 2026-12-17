-- Documentos gerados pelo sistema (boleto das Cobranças): a origem identifica o arquivo (ex.: "boleto:asaas:pay_123") e
-- impede gravar o mesmo arquivo duas vezes no escritório. Os documentos enviados pelas pessoas ficam sem origem.
ALTER TABLE "Document" ADD COLUMN "sourceKey" TEXT;
CREATE UNIQUE INDEX "Document_tenantId_sourceKey_key" ON "Document"("tenantId", "sourceKey");
