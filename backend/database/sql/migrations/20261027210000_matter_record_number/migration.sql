BEGIN;

-- A ficha pertence ao processo, independente de tipo ou pasta legada.
LOCK TABLE "Matter" IN ACCESS EXCLUSIVE MODE;
ALTER TABLE "Matter" ADD COLUMN "recordNumber" INTEGER;
WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "tenantId" ORDER BY "createdAt", "id") AS number
  FROM "Matter"
)
UPDATE "Matter" m SET "recordNumber" = numbered.number FROM numbered WHERE m."id" = numbered."id";
ALTER TABLE "Matter" ALTER COLUMN "recordNumber" SET NOT NULL;
ALTER TABLE "Matter" ADD CONSTRAINT "Matter_recordNumber_range" CHECK ("recordNumber" BETWEEN 1 AND 9999);
CREATE UNIQUE INDEX "Matter_tenantId_recordNumber_key" ON "Matter" ("tenantId", "recordNumber");

CREATE TABLE "MatterRecordCounter" (
  "tenantId" TEXT PRIMARY KEY,
  "value" INTEGER NOT NULL DEFAULT 0 CHECK ("value" BETWEEN 0 AND 9999)
);
INSERT INTO "MatterRecordCounter" ("tenantId", "value")
SELECT "tenantId", MAX("recordNumber") FROM "Matter" GROUP BY "tenantId";

ALTER TABLE "MatterRecordCounter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MatterRecordCounter" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "MatterRecordCounter"
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON "MatterRecordCounter" TO orvya_app, orvya_admin;

-- O upsert serializa inserções simultâneas e não reutiliza fichas excluídas.
CREATE FUNCTION assign_matter_record_number() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "MatterRecordCounter" ("tenantId", "value") VALUES (NEW."tenantId", 1)
  ON CONFLICT ("tenantId") DO UPDATE SET "value" = "MatterRecordCounter"."value" + 1
    WHERE "MatterRecordCounter"."value" < 9999
  RETURNING "value" INTO NEW."recordNumber";
  IF NEW."recordNumber" IS NULL THEN
    RAISE EXCEPTION 'MATTER_RECORD_NUMBER_EXHAUSTED';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER matter_assign_record_number BEFORE INSERT ON "Matter"
  FOR EACH ROW EXECUTE FUNCTION assign_matter_record_number();

CREATE FUNCTION protect_matter_record_number() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."recordNumber" IS DISTINCT FROM OLD."recordNumber" OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId" THEN
    RAISE EXCEPTION 'MATTER_RECORD_NUMBER_IMMUTABLE';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER matter_protect_record_number BEFORE UPDATE ON "Matter"
  FOR EACH ROW EXECUTE FUNCTION protect_matter_record_number();

COMMIT;
