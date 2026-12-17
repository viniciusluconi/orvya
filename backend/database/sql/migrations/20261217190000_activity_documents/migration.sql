-- Documentos do escritório anexados a uma atividade sem novo envio: só o vínculo; o arquivo continua em Documentos.
CREATE TABLE "ActivityDocument" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActivityDocument_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ActivityDocument_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ActivityDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ActivityDocument_activityId_documentId_key" ON "ActivityDocument"("activityId", "documentId");
CREATE INDEX "ActivityDocument_tenantId_activityId_createdAt_idx" ON "ActivityDocument"("tenantId", "activityId", "createdAt");
CREATE INDEX "ActivityDocument_tenantId_documentId_idx" ON "ActivityDocument"("tenantId", "documentId");
ALTER TABLE "ActivityDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityDocument" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ActivityDocument" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "ActivityDocument" TO orvya_app, orvya_admin;
