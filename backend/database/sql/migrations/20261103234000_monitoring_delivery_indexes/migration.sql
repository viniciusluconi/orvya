-- Índices do agendamento por escritório, destinos da coleta e central de notificações.
-- Sem alteração ou backfill de dados de usuários.
CREATE INDEX IF NOT EXISTS "ProcessMonitoring_tenant_due_idx"
  ON "ProcessMonitoring" ("tenantId", "requested", "suspended", "nextAttemptAt");

CREATE INDEX IF NOT EXISTS "MonitoringTarget_tenant_monitor_idx"
  ON "MonitoringTarget" ("tenantId", "monitoringId", "matterId");

CREATE INDEX IF NOT EXISTS "Alert_tenant_user_created_idx"
  ON "Alert" ("tenantId", "userId", "createdAt", "id");
