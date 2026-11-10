BEGIN;

DROP TRIGGER IF EXISTS "Contact_tagIds_tenant_check" ON "Contact";
DROP TRIGGER IF EXISTS "Matter_tagIds_tenant_check" ON "Matter";
DROP TRIGGER IF EXISTS "Activity_tagIds_tenant_check" ON "Activity";
DROP TRIGGER IF EXISTS "Consultation_tagIds_tenant_check" ON "Consultation";
DROP TRIGGER IF EXISTS "Document_tagIds_tenant_check" ON "Document";
DROP TRIGGER IF EXISTS "Movement_tagIds_tenant_check" ON "Movement";

ALTER TABLE "Contact" DROP COLUMN IF EXISTS "tagIds";
ALTER TABLE "Matter" DROP COLUMN IF EXISTS "tagIds";
ALTER TABLE "Activity" DROP COLUMN IF EXISTS "tagIds";
ALTER TABLE "Consultation" DROP COLUMN IF EXISTS "tagIds";
ALTER TABLE "Document" DROP COLUMN IF EXISTS "tagIds";
ALTER TABLE "Movement" DROP COLUMN IF EXISTS "tagIds";
DROP TABLE IF EXISTS "Tag";

DELETE FROM "AuditLog" WHERE entity = 'Tag' OR action IN ('tag.create', 'tag.update', 'tag.delete');
DELETE FROM "AuditLog"
WHERE ("before" ? 'tagIds' OR "after" ? 'tagIds')
  AND ("before" IS NULL OR "before" = 'null'::jsonb OR (jsonb_typeof("before") = 'object' AND "before" - 'tagIds' = '{}'::jsonb))
  AND ("after" IS NULL OR "after" = 'null'::jsonb OR (jsonb_typeof("after") = 'object' AND "after" - 'tagIds' = '{}'::jsonb));
UPDATE "AuditLog" SET "before" = "before" - 'tagIds' WHERE jsonb_typeof("before") = 'object' AND "before" ? 'tagIds';
UPDATE "AuditLog" SET "after" = "after" - 'tagIds' WHERE jsonb_typeof("after") = 'object' AND "after" ? 'tagIds';

COMMIT;
