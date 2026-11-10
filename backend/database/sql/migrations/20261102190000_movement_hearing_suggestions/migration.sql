ALTER TABLE "Alert" ADD COLUMN "movementMatterId" TEXT;
ALTER TABLE "Alert" ADD COLUMN "movementIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Alert" ADD COLUMN "handledMovementIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Reúne também os avisos anteriores, preservando leitura e destaque do grupo.
UPDATE "Alert" a SET "movementMatterId" = m.id
FROM "Matter" m
WHERE a.category = 'MOVEMENT' AND a."tenantId" = m."tenantId"
  AND a.link = '/app/matters/' || m.id;

WITH groups AS (
  SELECT "tenantId", "userId", "movementMatterId",
    (array_agg(id ORDER BY "createdAt" DESC, id DESC))[1] AS keeper,
    bool_or("readAt" IS NULL) AS unread, bool_or(important) AS important
  FROM "Alert" WHERE "movementMatterId" IS NOT NULL
  GROUP BY "tenantId", "userId", "movementMatterId"
)
UPDATE "Alert" a SET "readAt" = CASE WHEN g.unread THEN NULL ELSE a."readAt" END,
  important = g.important
FROM groups g WHERE a.id = g.keeper;

DELETE FROM "Alert" a USING "Alert" newer
WHERE a."movementMatterId" IS NOT NULL
  AND a."tenantId" = newer."tenantId" AND a."userId" = newer."userId"
  AND a."movementMatterId" = newer."movementMatterId"
  AND (a."createdAt", a.id) < (newer."createdAt", newer.id);

-- A FK Alert_userId_tenant_fkey é DEFERRABLE INITIALLY DEFERRED: o DELETE acima deixa checagens
-- pendentes e o Postgres recusa o CREATE INDEX ("pending trigger events") sem dispará-las antes.
SET CONSTRAINTS ALL IMMEDIATE;

CREATE UNIQUE INDEX "Alert_tenantId_userId_movementMatterId_key"
  ON "Alert"("tenantId", "userId", "movementMatterId");
