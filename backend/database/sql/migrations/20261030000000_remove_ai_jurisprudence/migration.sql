-- Remove as colunas, contadores, add-ons, flags e configurações da inteligência artificial e da jurisprudência.

-- AlterTable
ALTER TABLE "Plan" DROP COLUMN IF EXISTS "aiCredits", DROP COLUMN IF EXISTS "pleadingCredits";
ALTER TABLE "Movement" DROP COLUMN IF EXISTS "aiImportant", DROP COLUMN IF EXISTS "aiTranslation";
ALTER TABLE "Publication" DROP COLUMN IF EXISTS "aiSuggestion";

-- Add-ons, contadores mensais, flags e configuração global.
DELETE FROM "PlanAddon" WHERE "type" IN ('ARTIFICIAL_INTELLIGENCE', 'PLEADING_CREATOR');
DELETE FROM "TenantUsageCounter" WHERE "metric" IN ('AI_CREDITS', 'PLEADINGS');
DELETE FROM "FeatureFlag" WHERE "key" IN ('ai', 'jurisprudence');
DELETE FROM "GlobalSetting" WHERE "key" = 'ai.settings';

-- Recursos dos planos e limites personalizados por escritório.
UPDATE "Plan" SET "features" = "features" - 'ai' - 'jurisprudence'
WHERE jsonb_typeof("features") = 'object' AND ("features" ? 'ai' OR "features" ? 'jurisprudence');
UPDATE "Tenant" SET "customLimits" = "customLimits" - 'aiCredits' - 'pleadingCredits'
WHERE jsonb_typeof("customLimits") = 'object' AND ("customLimits" ? 'aiCredits' OR "customLimits" ? 'pleadingCredits');

-- Add-ons congelados nas assinaturas (lista de objetos com "type").
UPDATE "Subscription" SET "addonsSnapshot" = COALESCE((
  SELECT jsonb_agg(e) FROM jsonb_array_elements("addonsSnapshot") e
  WHERE e->>'type' IS NULL OR e->>'type' NOT IN ('ARTIFICIAL_INTELLIGENCE', 'PLEADING_CREATOR')
), '[]'::jsonb)
WHERE jsonb_typeof("addonsSnapshot") = 'array'
  AND EXISTS (SELECT 1 FROM jsonb_array_elements("addonsSnapshot") e WHERE e->>'type' IN ('ARTIFICIAL_INTELLIGENCE', 'PLEADING_CREATOR'));

-- Passo "ai" do checklist de publicações no onboarding (v2 → escritório → módulo → passo).
UPDATE "UserPreference" up SET "onboardingState" = jsonb_set(up."onboardingState", '{v2}', (
  SELECT jsonb_object_agg(t.key, CASE WHEN jsonb_typeof(t.value->'publications') = 'object' THEN jsonb_set(t.value, '{publications}', (t.value->'publications') - 'ai') ELSE t.value END)
  FROM jsonb_each(up."onboardingState"->'v2') t
))
WHERE jsonb_typeof(up."onboardingState"->'v2') = 'object'
  AND EXISTS (SELECT 1 FROM jsonb_each(up."onboardingState"->'v2') t WHERE jsonb_typeof(t.value->'publications') = 'object' AND t.value->'publications' ? 'ai');
