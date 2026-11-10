-- Apply the search policy to existing connectors, preserving credentials and other settings.
UPDATE "GlobalSetting"
SET "value" = jsonb_set(
      "value", '{config}',
      COALESCE(NULLIF("value"->'config', 'null'::jsonb), '{}'::jsonb)
        || '{"intervalSeconds":3,"concurrency":4}'::jsonb
    ),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" LIKE 'searchApi.integration.PUBLIC\_%' ESCAPE '\';

UPDATE "GlobalSetting"
SET "value" = jsonb_set(
      "value", '{config}',
      COALESCE(NULLIF("value"->'config', 'null'::jsonb), '{}'::jsonb)
        || '{"sessionLanes":4}'::jsonb
    ),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'searchApi.integration.JUSBR';

ALTER TABLE "ApiRateState" ALTER COLUMN "intervalMs" SET DEFAULT 3000;

-- Remove the previous base interval without shortening active provider restrictions.
UPDATE "ApiRateState"
SET "intervalMs" = 3000,
    "nextAllowedAt" = LEAST("nextAllowedAt", CURRENT_TIMESTAMP + INTERVAL '3 seconds'),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE ("service"::text IN ('DJEN', 'DATAJUD', 'JUSBR') OR "service"::text LIKE 'PUBLIC\_%' ESCAPE '\')
  AND ("reducedUntil" IS NULL OR "reducedUntil" <= CURRENT_TIMESTAMP)
  AND ("floorUntil" IS NULL OR "floorUntil" <= CURRENT_TIMESTAMP)
  AND ("pausedUntil" IS NULL OR "pausedUntil" <= CURRENT_TIMESTAMP)
  AND ("lastLimit" IS NULL OR "lastLimit" = 0);
