ALTER TABLE "Tenant" ADD COLUMN "acquisition" JSONB, ADD COLUMN "acquisitionVisitorId" TEXT,
  ADD COLUMN "acquisitionIntent" JSONB, ADD COLUMN "activatedAt" TIMESTAMP(3), ADD COLUMN "firstPurchaseAt" TIMESTAMP(3);
CREATE TABLE "AcquisitionVisitor" (
 "id" TEXT PRIMARY KEY, "consentDecided" BOOLEAN NOT NULL DEFAULT false, "analytics" BOOLEAN NOT NULL DEFAULT false, "marketing" BOOLEAN NOT NULL DEFAULT false,
 "context" JSONB, "intent" JSONB, "expiresAt" TIMESTAMP(3) NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL,
 "signupStartedAt" TIMESTAMP(3), "signupCompletedAt" TIMESTAMP(3), "stages" TEXT[] NOT NULL DEFAULT '{}'
);
CREATE TABLE "ConversionOutbox" (
 "id" TEXT PRIMARY KEY, "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE CASCADE,
 "eventName" TEXT NOT NULL, "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "value" DECIMAL(14,2), "currency" TEXT, "transactionId" TEXT UNIQUE,
 "status" TEXT NOT NULL DEFAULT 'PENDING', "attempts" INTEGER NOT NULL DEFAULT 0,
 "attemptedAt" TIMESTAMP(3), "acceptedAt" TIMESTAMP(3), "metaConfirmedAt" TIMESTAMP(3), "lastError" TEXT
);
CREATE UNIQUE INDEX "ConversionOutbox_tenantId_eventName_key" ON "ConversionOutbox"("tenantId", "eventName");
CREATE INDEX "ConversionOutbox_status_occurredAt_idx" ON "ConversionOutbox"("status", "occurredAt");
-- Trigger runs in the same transaction as the first useful record; seed records created
-- before signup commits are excluded because the registration marker does not exist yet.
CREATE FUNCTION public.orvya_acquisition_activation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_TABLE_NAME = 'Activity' THEN
  IF NEW."type"::text <> 'TASK' THEN RETURN NEW; END IF;
 END IF;
 IF EXISTS (SELECT 1 FROM public."ConversionOutbox" WHERE "tenantId" = NEW."tenantId" AND "eventName" = 'CompleteRegistration') THEN
  INSERT INTO public."ConversionOutbox" (id, "tenantId", "eventName", status)
   VALUES (NEW."tenantId" || ':Activation', NEW."tenantId", 'Activation', 'INTERNAL') ON CONFLICT DO NOTHING;
  UPDATE public."Tenant" SET "activatedAt" = COALESCE("activatedAt", CURRENT_TIMESTAMP) WHERE id = NEW."tenantId";
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.orvya_acquisition_activation() FROM PUBLIC;
CREATE TRIGGER acquisition_contact AFTER INSERT ON "Contact" FOR EACH ROW EXECUTE FUNCTION public.orvya_acquisition_activation();
CREATE TRIGGER acquisition_matter AFTER INSERT ON "Matter" FOR EACH ROW EXECUTE FUNCTION public.orvya_acquisition_activation();
CREATE TRIGGER acquisition_task AFTER INSERT ON "Activity" FOR EACH ROW EXECUTE FUNCTION public.orvya_acquisition_activation();

ALTER TABLE "PendingSignup" ADD COLUMN "completedTenantId" TEXT, ADD COLUMN "completedUserId" TEXT;
