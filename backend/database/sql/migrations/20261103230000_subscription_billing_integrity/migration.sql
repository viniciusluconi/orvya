ALTER TABLE "Subscription"
  ADD COLUMN "contractedPrice" DECIMAL(14,2),
  ADD COLUMN "planVersion" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "pendingPrice" DECIMAL(14,2),
  ADD COLUMN "pendingCustomPrice" DECIMAL(14,2);

-- Preserve the currently contracted amount when the public catalog changes.
UPDATE "Subscription" s
SET "contractedPrice" = COALESCE(s."customPrice", p."promoValue", p."value")
FROM "PlanPrice" p
WHERE p."planId" = s."planId" AND p."cycle" = s."cycle";

UPDATE "Subscription" s
SET "pendingPrice" = COALESCE(s."customPrice", p."promoValue", p."value"),
    "pendingCustomPrice" = s."customPrice"
FROM "PlanPrice" p
WHERE p."planId" = COALESCE(s."pendingPlanId", s."planId")
  AND p."cycle" = COALESCE(s."pendingCycle", s."cycle")
  AND s."pendingChangeAt" IS NOT NULL;

ALTER TABLE "PlatformInvoice" ADD COLUMN "cycle" "RecurrenceCycle";
