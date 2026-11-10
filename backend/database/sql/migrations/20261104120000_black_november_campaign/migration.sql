ALTER TABLE "PlanPrice" ADD COLUMN "promoEndsAt" TIMESTAMP(3);

-- Preserva os preços já contratados antes de alterar o catálogo público.
UPDATE "Subscription" AS s
SET "contractedPrice" = COALESCE(pp."promoValue", pp."value")
FROM "PlanPrice" AS pp JOIN "Plan" AS p ON p.id = pp."planId"
WHERE s."planId" = pp."planId" AND s.cycle = pp.cycle
  AND s."contractedPrice" IS NULL
  AND p."isActive" AND p."isPublic" AND pp.value > 0
  AND CURRENT_TIMESTAMP < TIMESTAMPTZ '2026-12-01 03:00:00+00';

-- Desconto sobre o preço de tabela de cada ciclo, sem acumular promoções.
UPDATE "PlanPrice" AS pp
SET "promoValue" = ROUND(pp.value * CASE WHEN pp.cycle = 'YEARLY' THEN 0.50 ELSE 0.80 END, 2),
    "promoEndsAt" = TIMESTAMP '2026-12-01 03:00:00'
FROM "Plan" AS p
WHERE p.id = pp."planId" AND p."isActive" AND p."isPublic" AND pp.value > 0
  AND CURRENT_TIMESTAMP < TIMESTAMPTZ '2026-12-01 03:00:00+00';

UPDATE "Plan" SET "updatedAt" = CURRENT_TIMESTAMP
WHERE id IN (SELECT "planId" FROM "PlanPrice" WHERE "promoEndsAt" = TIMESTAMP '2026-12-01 03:00:00');
