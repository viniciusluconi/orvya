CREATE TABLE "ActivityAttachment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActivityAttachment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ActivityAttachment_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ActivityAttachment_storageKey_key" ON "ActivityAttachment"("storageKey");
CREATE INDEX "ActivityAttachment_tenantId_activityId_createdAt_idx" ON "ActivityAttachment"("tenantId", "activityId", "createdAt");
ALTER TABLE "ActivityAttachment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityAttachment" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ActivityAttachment" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "ActivityAttachment" TO orvya_app, orvya_admin;
