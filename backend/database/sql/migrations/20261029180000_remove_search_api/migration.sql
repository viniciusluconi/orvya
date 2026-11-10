-- A API Buscas interna foi substituída pela integração externa ODJUD (GlobalSetting "odjud.settings").
-- Remove as tabelas operacionais, os enums e as configurações/sessões cifradas que só ela usava.
-- Movement.sourceKey/provenance e PublicationSearch.lastSyncAt continuam em uso pelo app.

-- DropTable
DROP TABLE IF EXISTS "ApiRateState";
DROP TABLE IF EXISTS "ApiRateMetric";
DROP TABLE IF EXISTS "PublicLookupEvent";
DROP TABLE IF EXISTS "CaptchaSolve";
DROP TABLE IF EXISTS "PublicCollection";
DROP TABLE IF EXISTS "PublicCollectionUse";
DROP TABLE IF EXISTS "WorkerLease";
DROP TABLE IF EXISTS "ServiceHeartbeat";
DROP TABLE IF EXISTS "DailyListRun";
DROP TABLE IF EXISTS "QualityMetricDaily";
DROP TABLE IF EXISTS "ApiRequestLease";
DROP TABLE IF EXISTS "ProcessChangeSignal";

-- DropEnum
DROP TYPE IF EXISTS "PublicCourt";
DROP TYPE IF EXISTS "PublicLookupKind";
DROP TYPE IF EXISTS "PublicLookupOutcome";
DROP TYPE IF EXISTS "PublicCaptchaOutcome";
DROP TYPE IF EXISTS "PublicFallbackOutcome";
DROP TYPE IF EXISTS "CaptchaSolveStatus";
DROP TYPE IF EXISTS "ServiceName";

-- Credenciais, sessões de tribunais e parâmetros da API Buscas.
DELETE FROM "GlobalSetting"
WHERE "key" LIKE 'searchApi.%'
   OR "key" IN ('jusbrSession', 'projudiTjprSession')
   OR "key" LIKE 'eproc%Session';
