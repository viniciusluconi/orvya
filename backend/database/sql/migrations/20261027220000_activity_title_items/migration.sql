BEGIN;

-- Catálogos vazios: títulos existentes permanecem como histórico, sem backfill.
CREATE TABLE "ActivityTitleItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "type" "ActivityType" NOT NULL,
    "name" TEXT NOT NULL,
    CONSTRAINT "ActivityTitleItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ActivityTitleItem_type_check" CHECK ("type" IN ('EVENT', 'DEADLINE', 'HEARING'))
);
CREATE UNIQUE INDEX "ActivityTitleItem_tenantId_type_name_key" ON "ActivityTitleItem"("tenantId", "type", "name");
CREATE UNIQUE INDEX "ActivityTitleItem_normalized_name_key" ON "ActivityTitleItem"("tenantId", "type", LOWER(BTRIM("name")));
ALTER TABLE "Activity" ADD COLUMN "titleItemId" TEXT;
CREATE INDEX "Activity_tenantId_titleItemId_idx" ON "Activity"("tenantId", "titleItemId");
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_titleItemId_fkey" FOREIGN KEY ("titleItemId") REFERENCES "ActivityTitleItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ActivityTitleItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityTitleItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ActivityTitleItem" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "ActivityTitleItem" TO orvya_app, orvya_admin;

COMMIT;
