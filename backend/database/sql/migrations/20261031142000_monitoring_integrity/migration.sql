-- Pending searches execute natively and never reserve monitoring capacity.
UPDATE "LawsuitMonitor" SET "creditsUsed"=0 WHERE status IN ('QUEUED','RUNNING');

ALTER TABLE "ProcessMonitoring" ADD CONSTRAINT "ProcessMonitoring_normalized_cnj"
  CHECK ("cnjNumber" ~ '^[0-9]{20}$');
ALTER TABLE "MonitoringTarget" ADD CONSTRAINT "MonitoringTarget_consistent_key"
  CHECK ("targetKey" = CASE WHEN "instanceId" IS NULL THEN 'matter:' || "matterId" ELSE 'instance:' || "instanceId" END);

-- An instance target must belong to the same process, as well as the same office.
CREATE UNIQUE INDEX "MatterInstance_monitoring_parent_key" ON "MatterInstance"(id,"matterId","tenantId");
ALTER TABLE "MonitoringTarget" ADD CONSTRAINT "MonitoringTarget_instance_parent_fkey"
  FOREIGN KEY ("instanceId","matterId","tenantId") REFERENCES "MatterInstance"(id,"matterId","tenantId") ON DELETE CASCADE;
