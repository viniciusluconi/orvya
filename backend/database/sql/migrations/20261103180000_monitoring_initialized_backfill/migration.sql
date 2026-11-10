-- 20261031140000/20261031141000 converteram os processos já monitorados com initialized=false: a primeira
-- coleta foi tratada como carga inicial e gravou os andamentos novos sem alerta. O vínculo cujo processo
-- (ou instância) já tem andamentos automáticos já passou pela carga inicial.
UPDATE "MonitoringTarget" t SET initialized = true
WHERE NOT t.initialized AND EXISTS (
  SELECT 1 FROM "Movement" mv
  WHERE mv."tenantId" = t."tenantId" AND mv."matterId" = t."matterId" AND mv.source = 'AUTOMATIC'
    AND mv."instanceId" IS NOT DISTINCT FROM t."instanceId"
);

UPDATE "ProcessMonitoring" pm SET initialized = true
WHERE NOT pm.initialized
  AND EXISTS (SELECT 1 FROM "MonitoringTarget" t WHERE t."monitoringId" = pm.id AND t."tenantId" = pm."tenantId")
  AND NOT EXISTS (
    SELECT 1 FROM "MonitoringTarget" t
    WHERE t."monitoringId" = pm.id AND t."tenantId" = pm."tenantId" AND NOT t.initialized
  );
