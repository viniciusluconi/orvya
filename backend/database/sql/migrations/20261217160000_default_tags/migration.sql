-- Etiquetas padrão em todos os escritórios existentes (as mesmas de TenantProvisioningService::DEFAULT_TAGS, que os
-- novos recebem no cadastro). Quem já tem uma etiqueta com o mesmo nome (sem diferenciar maiúsculas) fica com a sua.
INSERT INTO "Tag" ("id", "tenantId", "name", "color", "createdAt", "updatedAt")
SELECT 'tag_' || md5(t."id" || ':' || d."name"), t."id", d."name", d."color", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Tenant" t
CROSS JOIN (VALUES ('Urgente', 'red'), ('Importante', 'amber'), ('Resolvido', 'green'), ('Em análise', 'yellow')) AS d ("name", "color")
WHERE t."deletedAt" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Tag" x WHERE x."tenantId" = t."id" AND lower(x."name") = lower(d."name"))
ON CONFLICT DO NOTHING;
