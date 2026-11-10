BEGIN;

ALTER TABLE "ActivityTitleItem" DROP CONSTRAINT "ActivityTitleItem_type_check";
ALTER TABLE "ActivityTitleItem" ADD CONSTRAINT "ActivityTitleItem_type_check"
  CHECK ("type" IN ('TASK', 'EVENT', 'DEADLINE', 'HEARING'));

-- O proprietário que executa migrations precisa enumerar os escritórios mesmo
-- sem BYPASSRLS. A política continua valendo para o papel da aplicação.
ALTER TABLE "Tenant" NO FORCE ROW LEVEL SECURITY;

-- Reconcilia inclusive tarefas concluídas, excluídas e ocorrências de recorrência.
-- Cada escritório recebe seu próprio catálogo. Não inferimos equivalências semânticas
-- nem alteramos o texto histórico da atividade: apenas caixa e espaços externos são ignorados.
DO $$
DECLARE office RECORD;
BEGIN
  FOR office IN SELECT "id" FROM "Tenant" LOOP
    PERFORM set_config('app.tenant_id', office."id", true);
    INSERT INTO "ActivityTitleItem" ("id", "tenantId", "type", "name")
    SELECT 'task_title_' || md5(office."id" || ':' || LOWER(name)), office."id", 'TASK', name
    FROM (
      SELECT DISTINCT ON (LOWER(COALESCE(NULLIF(BTRIM("title"), ''), 'Tarefa sem título')))
        COALESCE(NULLIF(BTRIM("title"), ''), 'Tarefa sem título') AS name
      FROM "Activity" WHERE "tenantId" = office."id" AND "type" = 'TASK'
      ORDER BY LOWER(COALESCE(NULLIF(BTRIM("title"), ''), 'Tarefa sem título')), "createdAt", "id"
    ) titles
    ON CONFLICT ("tenantId", "type", LOWER(BTRIM("name"))) DO NOTHING;

    UPDATE "Activity" a SET "titleItemId" = item."id", "version" = a."version" + 1, "updatedAt" = CURRENT_TIMESTAMP
    FROM "ActivityTitleItem" item
    WHERE a."tenantId" = office."id" AND a."type" = 'TASK'
      AND item."tenantId" = a."tenantId" AND item."type" = 'TASK'
      AND LOWER(BTRIM(item."name")) = LOWER(COALESCE(NULLIF(BTRIM(a."title"), ''), 'Tarefa sem título'))
      AND a."titleItemId" IS DISTINCT FROM item."id";
  END LOOP;
END $$;

ALTER TABLE "Tenant" FORCE ROW LEVEL SECURITY;

COMMIT;
