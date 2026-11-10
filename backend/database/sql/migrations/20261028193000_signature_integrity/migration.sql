-- Assinatura digital: todos os registros pertencem ao escritório do envelope.
ALTER TABLE "SignatureEnvelope" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SignatureEnvelope" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SignatureEnvelope";
CREATE POLICY tenant_isolation ON "SignatureEnvelope" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "SignatureSigner" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SignatureSigner" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SignatureSigner";
CREATE POLICY tenant_isolation ON "SignatureSigner" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "SignatureField" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SignatureField" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SignatureField";
CREATE POLICY tenant_isolation ON "SignatureField" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "SignatureArtifact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SignatureArtifact" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SignatureArtifact";
CREATE POLICY tenant_isolation ON "SignatureArtifact" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "SignatureIdPhoto" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SignatureIdPhoto" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SignatureIdPhoto";
CREATE POLICY tenant_isolation ON "SignatureIdPhoto" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "SignatureEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SignatureEvidence" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SignatureEvidence";
CREATE POLICY tenant_isolation ON "SignatureEvidence" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON "SignatureEnvelope", "SignatureSigner", "SignatureField", "SignatureArtifact", "SignatureIdPhoto", "SignatureEvidence" TO orvya_app, orvya_admin;
REVOKE UPDATE, DELETE ON "SignatureEvidence" FROM orvya_app;
-- Each relation must remain in the envelope's tenant, even through privileged SQL.
DO $$
DECLARE r record; constraint_name text;
BEGIN
  FOR r IN
    SELECT src.relname AS source, sa.attname AS field, dst.relname AS target, da.attname AS target_field
    FROM pg_constraint c
    JOIN pg_class src ON src.oid = c.conrelid
    JOIN pg_class dst ON dst.oid = c.confrelid
    JOIN pg_attribute sa ON sa.attrelid = src.oid AND sa.attnum = c.conkey[1]
    JOIN pg_attribute da ON da.attrelid = dst.oid AND da.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND src.relname LIKE 'Signature%'
      AND src.relnamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = dst.oid AND attname = 'tenantId' AND NOT attisdropped)
  LOOP
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I ("tenantId", %I)', r.target || '_tenant_' || r.target_field || '_key', r.target, r.target_field);
    constraint_name := r.source || '_' || r.field || '_tenant_fkey';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = format('%I', r.source)::regclass AND conname = constraint_name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("tenantId", %I) REFERENCES %I ("tenantId", %I) DEFERRABLE INITIALLY DEFERRED', r.source, constraint_name, r.field, r.target, r.target_field);
    END IF;
  END LOOP;
END $$;
ALTER TABLE "SignatureArtifact" ADD CONSTRAINT "SignatureArtifact_storage_scope_check" CHECK ("storageKey" LIKE 'tenants/' || "tenantId" || '/%' AND "storageKey" NOT LIKE '%/../%');
ALTER TABLE "SignatureIdPhoto" ADD CONSTRAINT "SignatureIdPhoto_storage_scope_check" CHECK ("storageKey" LIKE 'tenants/' || "tenantId" || '/%' AND "storageKey" NOT LIKE '%/../%');
ALTER TABLE "SignatureSigner" ADD CONSTRAINT "SignatureSigner_image_size_check" CHECK (octet_length("signatureImage") <= 204800 AND octet_length("initialsImage") <= 204800);
CREATE FUNCTION signature_fields_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE env text; state text;
BEGIN
  env := CASE WHEN TG_OP = 'DELETE' THEN OLD."envelopeId" ELSE NEW."envelopeId" END;
  SELECT status::text INTO state FROM "SignatureEnvelope" WHERE id = env;
  IF state IS NOT NULL AND state <> 'DRAFT' THEN
    IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'Signature fields are frozen after sending' USING ERRCODE = '23514'; END IF;
    IF (to_jsonb(NEW) - ARRAY['value','filledAt']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['value','filledAt']) THEN
      RAISE EXCEPTION 'Signature fields are frozen after sending' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER signature_fields_frozen BEFORE INSERT OR UPDATE OR DELETE ON "SignatureField" FOR EACH ROW EXECUTE FUNCTION signature_fields_frozen();
