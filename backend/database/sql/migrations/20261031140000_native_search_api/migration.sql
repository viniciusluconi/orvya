-- CreateEnum
CREATE TYPE "PublicCourt" AS ENUM ('TJPR', 'TJSC', 'TJRS', 'TJSP', 'TJPR_PROJUDI', 'TJAC', 'TJAL', 'TJAP', 'TJAM', 'TJBA', 'TJCE', 'TJES', 'TJGO', 'TJMA', 'TJMT', 'TJMS', 'TJMG', 'TJPA', 'TJPB', 'TJPE', 'TJPI', 'TJRJ', 'TJRN', 'TJRO', 'TJRR', 'TJSE', 'TJTO', 'TJDFT', 'JFPR', 'JFSC', 'JFRS', 'TRF1', 'JFRJ', 'JFES', 'TRF3', 'TRF5', 'JFMG', 'TRT1', 'TRT2', 'TRT3', 'TRT4', 'TRT5', 'TRT6', 'TRT7', 'TRT8', 'TRT9', 'TRT10', 'TRT11', 'TRT12', 'TRT13', 'TRT14', 'TRT15', 'TRT16', 'TRT17', 'TRT18', 'TRT19', 'TRT20', 'TRT21', 'TRT22', 'TRT23', 'TRT24', 'TRF2', 'TRF4', 'TRF6', 'STJ', 'TST', 'CNJ');

-- CreateEnum
CREATE TYPE "PublicLookupKind" AS ENUM ('LOOKUP', 'MONITORING', 'TEST', 'ENRICHMENT');

-- CreateEnum
CREATE TYPE "PublicLookupOutcome" AS ENUM ('SUCCESS', 'NOT_FOUND', 'ERROR');

-- CreateEnum
CREATE TYPE "PublicCaptchaOutcome" AS ENUM ('NONE', 'SOLVED', 'FAILED', 'SKIPPED', 'REUSED');

-- CreateEnum
CREATE TYPE "PublicFallbackOutcome" AS ENUM ('SUCCESS', 'NOT_FOUND', 'ERROR', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "CaptchaSolveStatus" AS ENUM ('PENDING', 'UNKNOWN', 'SOLVED', 'FAILED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ServiceName" AS ENUM ('APP', 'WORKER', 'DATABASE', 'AGENT', 'STORAGE', 'EMAIL', 'GOOGLE', 'GOOGLE_CALENDAR', 'CEP', 'CNPJ', 'SGT', 'DJEN', 'JUSBR', 'DATAJUD', 'CNJ_DAILY_LIST', 'ASAAS', 'CONVERTER', 'INDICES', 'BACKUP', 'TERMINAL', 'PUBLIC_TJPR', 'PUBLIC_TJSC', 'PUBLIC_TJRS', 'PUBLIC_TJSP', 'PUBLIC_TJPR_PROJUDI', 'TWOCAPTCHA', 'PUBLIC_TJAC', 'PUBLIC_TJAL', 'PUBLIC_TJAP', 'PUBLIC_TJAM', 'PUBLIC_TJBA', 'PUBLIC_TJCE', 'PUBLIC_TJES', 'PUBLIC_TJGO', 'PUBLIC_TJMA', 'PUBLIC_TJMT', 'PUBLIC_TJMS', 'PUBLIC_TJMG', 'PUBLIC_TJPA', 'PUBLIC_TJPB', 'PUBLIC_TJPE', 'PUBLIC_TJPI', 'PUBLIC_TJRJ', 'PUBLIC_TJRN', 'PUBLIC_TJRO', 'PUBLIC_TJRR', 'PUBLIC_TJSE', 'PUBLIC_TJTO', 'PUBLIC_TJDFT', 'PUBLIC_JFPR', 'PUBLIC_JFSC', 'PUBLIC_JFRS', 'PUBLIC_TRF1', 'PUBLIC_JFRJ', 'PUBLIC_JFES', 'PUBLIC_TRF3', 'PUBLIC_TRF5', 'PUBLIC_JFMG', 'PUBLIC_TRT1', 'PUBLIC_TRT2', 'PUBLIC_TRT3', 'PUBLIC_TRT4', 'PUBLIC_TRT5', 'PUBLIC_TRT6', 'PUBLIC_TRT7', 'PUBLIC_TRT8', 'PUBLIC_TRT9', 'PUBLIC_TRT10', 'PUBLIC_TRT11', 'PUBLIC_TRT12', 'PUBLIC_TRT13', 'PUBLIC_TRT14', 'PUBLIC_TRT15', 'PUBLIC_TRT16', 'PUBLIC_TRT17', 'PUBLIC_TRT18', 'PUBLIC_TRT19', 'PUBLIC_TRT20', 'PUBLIC_TRT21', 'PUBLIC_TRT22', 'PUBLIC_TRT23', 'PUBLIC_TRT24', 'PUBLIC_TRF2', 'PUBLIC_TRF4', 'PUBLIC_TRF6', 'PUBLIC_STJ', 'PUBLIC_TST', 'PUBLIC_CNJ', 'PUBLIC_TJPR_G2', 'PUBLIC_TJSC_G2', 'PUBLIC_TJRS_G2', 'PUBLIC_TJSP_G2', 'PUBLIC_TJAC_G2', 'PUBLIC_TJAL_G2', 'PUBLIC_TJAP_G2', 'PUBLIC_TJAM_G2', 'PUBLIC_TJBA_G2', 'PUBLIC_TJCE_G2', 'PUBLIC_TJMA_G2', 'PUBLIC_TJMS_G2', 'PUBLIC_TJMG_G2', 'PUBLIC_TJPB_G2', 'PUBLIC_TJPE_G2', 'PUBLIC_TJRJ_G2', 'PUBLIC_TJRN_G2', 'PUBLIC_TJRO_G2', 'PUBLIC_TJDFT_G2', 'PUBLIC_TRF1_G2', 'PUBLIC_TRF3_G2', 'PUBLIC_TRF5_G2');

-- AlterTable
ALTER TABLE "LawsuitMonitor" ADD COLUMN     "modalityId" TEXT,
ADD COLUMN     "parameters" JSONB,
ALTER COLUMN "creditsUsed" SET DEFAULT 0;

-- CreateTable
CREATE TABLE "ApiRateState" (
    "service" "ServiceName" NOT NULL,
    "nextAllowedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pausedUntil" TIMESTAMPTZ(3),
    "intervalMs" INTEGER NOT NULL DEFAULT 1000,
    "reducedUntil" TIMESTAMPTZ(3),
    "lastLimit" INTEGER,
    "lastRemaining" INTEGER,
    "windowStartedAt" TIMESTAMPTZ(3),
    "windowRequests" INTEGER NOT NULL DEFAULT 0,
    "calmStreak" INTEGER NOT NULL DEFAULT 0,
    "floorMs" INTEGER,
    "floorUntil" TIMESTAMPTZ(3),
    "recentRefusals" JSONB NOT NULL DEFAULT '[]',
    "rateLimitStreak" INTEGER NOT NULL DEFAULT 0,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "circuitOpenUntil" TIMESTAMPTZ(3),
    "inFlight" JSONB NOT NULL DEFAULT '[]',
    "highWaitUntil" TIMESTAMPTZ(3),
    "accessBlockedStatus" INTEGER,
    "accessBlockedAt" TIMESTAMPTZ(3),
    "circuitGeneration" INTEGER NOT NULL DEFAULT 0,
    "lastResetAt" TIMESTAMPTZ(3),
    "rateHeaders" JSONB NOT NULL DEFAULT '{}',
    "recentRequests" JSONB NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ApiRateState_pkey" PRIMARY KEY ("service")
);

-- CreateTable
CREATE TABLE "ApiRateMetric" (
    "service" "ServiceName" NOT NULL,
    "minute" TIMESTAMPTZ(0) NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "rateLimited" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "totalMs" INTEGER NOT NULL DEFAULT 0,
    "responses" INTEGER NOT NULL DEFAULT 0,
    "statusCounts" JSONB NOT NULL DEFAULT '{}',
    "retries" INTEGER NOT NULL DEFAULT 0,
    "timeouts" INTEGER NOT NULL DEFAULT 0,
    "circuitOpened" INTEGER NOT NULL DEFAULT 0,
    "circuitClosed" INTEGER NOT NULL DEFAULT 0,
    "cacheHits" INTEGER NOT NULL DEFAULT 0,
    "cacheMisses" INTEGER NOT NULL DEFAULT 0,
    "coalesced" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ApiRateMetric_pkey" PRIMARY KEY ("service","minute")
);

-- CreateTable
CREATE TABLE "PublicLookupEvent" (
    "id" TEXT NOT NULL,
    "court" "PublicCourt" NOT NULL,
    "kind" "PublicLookupKind" NOT NULL,
    "outcome" "PublicLookupOutcome" NOT NULL,
    "errorCode" VARCHAR(40),
    "message" VARCHAR(300),
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "captcha" "PublicCaptchaOutcome" NOT NULL DEFAULT 'NONE',
    "fallback" "PublicFallbackOutcome",
    "fallbackMs" INTEGER,
    "movements" INTEGER,
    "tenantId" TEXT,
    "numberDigits" VARCHAR(20),
    "httpRequests" INTEGER NOT NULL DEFAULT 0,
    "grade" VARCHAR(4),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicLookupEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaptchaSolve" (
    "id" TEXT NOT NULL,
    "collectionId" VARCHAR(64),
    "court" "PublicCourt",
    "kind" VARCHAR(30) NOT NULL,
    "purpose" VARCHAR(20),
    "status" "CaptchaSolveStatus" NOT NULL,
    "errorCode" VARCHAR(60),
    "costUsd" DECIMAL(10,5),
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "taskId" VARCHAR(40),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaptchaSolve_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicCollection" (
    "id" VARCHAR(64) NOT NULL,
    "source" VARCHAR(80) NOT NULL,
    "numberDigits" VARCHAR(20) NOT NULL,
    "payload" JSONB NOT NULL,
    "collectedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PublicCollection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicCollectionUse" (
    "id" TEXT NOT NULL,
    "collectionId" VARCHAR(64) NOT NULL,
    "source" VARCHAR(80) NOT NULL,
    "numberDigits" VARCHAR(20) NOT NULL,
    "tenantId" TEXT,
    "kind" "PublicLookupKind" NOT NULL,
    "reused" BOOLEAN NOT NULL DEFAULT false,
    "captchaAvoided" BOOLEAN NOT NULL DEFAULT false,
    "collectedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicCollectionUse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkerLease" (
    "name" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "acquiredAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WorkerLease_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "ServiceHeartbeat" (
    "service" "ServiceName" NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "message" TEXT,
    "details" JSONB,

    CONSTRAINT "ServiceHeartbeat_pkey" PRIMARY KEY ("service")
);

-- CreateTable
CREATE TABLE "DailyListRun" (
    "day" DATE NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "records" INTEGER NOT NULL DEFAULT 0,
    "matched" INTEGER NOT NULL DEFAULT 0,
    "rssMb" INTEGER,
    "error" VARCHAR(500),
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "DailyListRun_pkey" PRIMARY KEY ("day")
);

-- CreateTable
CREATE TABLE "QualityMetricDaily" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "scope" VARCHAR(20) NOT NULL,
    "scopeKey" VARCHAR(64) NOT NULL DEFAULT '',
    "metric" VARCHAR(60) NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "sample" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QualityMetricDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiRequestLease" (
    "key" TEXT NOT NULL,
    "service" "ServiceName" NOT NULL,
    "token" TEXT NOT NULL,
    "leaseUntil" TIMESTAMPTZ(3) NOT NULL,
    "result" JSONB,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ApiRequestLease_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "ProcessChangeSignal" (
    "id" TEXT NOT NULL,
    "numberDigits" VARCHAR(20) NOT NULL,
    "day" DATE NOT NULL,
    "operations" TEXT[],
    "court" VARCHAR(20),
    "instance" VARCHAR(30),
    "status" VARCHAR(200),
    "statusAt" TIMESTAMPTZ(3),
    "phase" VARCHAR(100),
    "organ" VARCHAR(300),
    "organCode" INTEGER,
    "classCode" INTEGER,
    "subjectCode" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessChangeSignal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessMonitoring" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "cnjNumber" TEXT NOT NULL,
    "requested" BOOLEAN NOT NULL DEFAULT true,
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "enabledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastCompleteAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastSource" TEXT,
    "initialized" BOOLEAN NOT NULL DEFAULT false,
    "signalAt" TIMESTAMP(3),
    "auditedAt" TIMESTAMP(3),

    CONSTRAINT "ProcessMonitoring_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MonitoringTarget" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "monitoringId" TEXT NOT NULL,
    "matterId" TEXT NOT NULL,
    "instanceId" TEXT,
    "targetKey" TEXT NOT NULL,

    CONSTRAINT "MonitoringTarget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PublicLookupEvent_court_createdAt_idx" ON "PublicLookupEvent"("court", "createdAt");

-- CreateIndex
CREATE INDEX "PublicLookupEvent_createdAt_idx" ON "PublicLookupEvent"("createdAt");

-- CreateIndex
CREATE INDEX "CaptchaSolve_createdAt_idx" ON "CaptchaSolve"("createdAt");

-- CreateIndex
CREATE INDEX "CaptchaSolve_court_createdAt_idx" ON "CaptchaSolve"("court", "createdAt");

-- CreateIndex
CREATE INDEX "CaptchaSolve_collectionId_createdAt_idx" ON "CaptchaSolve"("collectionId", "createdAt");

-- CreateIndex
CREATE INDEX "PublicCollection_expiresAt_idx" ON "PublicCollection"("expiresAt");

-- CreateIndex
CREATE INDEX "PublicCollection_source_numberDigits_idx" ON "PublicCollection"("source", "numberDigits");

-- CreateIndex
CREATE INDEX "PublicCollectionUse_source_createdAt_idx" ON "PublicCollectionUse"("source", "createdAt");

-- CreateIndex
CREATE INDEX "PublicCollectionUse_collectionId_collectedAt_idx" ON "PublicCollectionUse"("collectionId", "collectedAt");

-- CreateIndex
CREATE INDEX "QualityMetricDaily_metric_day_idx" ON "QualityMetricDaily"("metric", "day");

-- CreateIndex
CREATE UNIQUE INDEX "QualityMetricDaily_day_scope_scopeKey_metric_key" ON "QualityMetricDaily"("day", "scope", "scopeKey", "metric");

-- CreateIndex
CREATE INDEX "ApiRequestLease_expiresAt_idx" ON "ApiRequestLease"("expiresAt");

-- CreateIndex
CREATE INDEX "ProcessChangeSignal_day_idx" ON "ProcessChangeSignal"("day");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessChangeSignal_numberDigits_day_key" ON "ProcessChangeSignal"("numberDigits", "day");

-- CreateIndex
CREATE INDEX "ProcessMonitoring_tenantId_requested_enabledAt_idx" ON "ProcessMonitoring"("tenantId", "requested", "enabledAt");

-- CreateIndex
CREATE INDEX "ProcessMonitoring_requested_suspended_nextAttemptAt_idx" ON "ProcessMonitoring"("requested", "suspended", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessMonitoring_tenantId_cnjNumber_key" ON "ProcessMonitoring"("tenantId", "cnjNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessMonitoring_id_tenantId_key" ON "ProcessMonitoring"("id", "tenantId");

-- CreateIndex
CREATE INDEX "MonitoringTarget_tenantId_matterId_idx" ON "MonitoringTarget"("tenantId", "matterId");

-- CreateIndex
CREATE UNIQUE INDEX "MonitoringTarget_tenantId_targetKey_key" ON "MonitoringTarget"("tenantId", "targetKey");

-- AddForeignKey
ALTER TABLE "MonitoringTarget" ADD CONSTRAINT "MonitoringTarget_monitoringId_tenantId_fkey" FOREIGN KEY ("monitoringId", "tenantId") REFERENCES "ProcessMonitoring"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve enabled interests, consolidate masked CNJs and keep completed search history.
INSERT INTO "ProcessMonitoring" ("id","tenantId","cnjNumber","enabledAt","nextAttemptAt","requested","suspended","generation","initialized")
SELECT 'mon_' || md5("tenantId" || ':' || cnj), "tenantId",cnj,min(at),now(),true,false,0,false
FROM (
 SELECT m."tenantId",regexp_replace(m."cnjNumber",'[^0-9]','','g') cnj,m."createdAt" at
 FROM "Matter" m WHERE m."isMonitored" AND m."deletedAt" IS NULL AND m.status='ACTIVE'
 UNION ALL
 SELECT i."tenantId",regexp_replace(i."cnjNumber",'[^0-9]','','g'),i."createdAt"
 FROM "MatterInstance" i JOIN "Matter" m ON m.id=i."matterId" AND m."tenantId"=i."tenantId"
 WHERE i."isMonitored" AND m."deletedAt" IS NULL AND m.status='ACTIVE'
) interests WHERE cnj ~ '^[0-9]{20}$' GROUP BY "tenantId",cnj;
INSERT INTO "MonitoringTarget" (id,"tenantId","monitoringId","matterId","instanceId","targetKey")
SELECT 'tgt_'||md5('matter:'||m.id),m."tenantId",pm.id,m.id,null,'matter:'||m.id
FROM "Matter" m JOIN "ProcessMonitoring" pm ON pm."tenantId"=m."tenantId" AND pm."cnjNumber"=regexp_replace(m."cnjNumber",'[^0-9]','','g')
WHERE m."isMonitored" AND m."deletedAt" IS NULL AND m.status='ACTIVE';
INSERT INTO "MonitoringTarget" (id,"tenantId","monitoringId","matterId","instanceId","targetKey")
SELECT 'tgt_'||md5('instance:'||i.id),i."tenantId",pm.id,i."matterId",i.id,'instance:'||i.id
FROM "MatterInstance" i JOIN "ProcessMonitoring" pm ON pm."tenantId"=i."tenantId" AND pm."cnjNumber"=regexp_replace(i."cnjNumber",'[^0-9]','','g')
JOIN "Matter" m ON m.id=i."matterId" AND m."tenantId"=i."tenantId"
WHERE i."isMonitored" AND m."deletedAt" IS NULL AND m.status='ACTIVE';
WITH ranked AS (
 SELECT pm.id,row_number() OVER (PARTITION BY pm."tenantId" ORDER BY pm."enabledAt",pm.id) position,
 CASE WHEN t."customLimits"->'monitoredLawsuits'->>'value' IS NOT NULL AND
 (t."customLimits"->'monitoredLawsuits'->>'expiresAt' IS NULL OR (t."customLimits"->'monitoredLawsuits'->>'expiresAt')::timestamptz > now())
 THEN (t."customLimits"->'monitoredLawsuits'->>'value')::numeric ELSE coalesce(p."monitoredLawsuits",0) END capacity
 FROM "ProcessMonitoring" pm JOIN "Tenant" t ON t.id=pm."tenantId"
 LEFT JOIN "Subscription" s ON s."tenantId"=t.id LEFT JOIN "Plan" p ON p.id=s."planId"
) UPDATE "ProcessMonitoring" pm SET suspended=(r.position>r.capacity) FROM ranked r WHERE r.id=pm.id;
UPDATE "LawsuitMonitor" SET "status"='QUEUED',"providerSearchId"=null,"searchAttempt"="searchAttempt"+1,"startedAt"=null,"finishedAt"=null,"errorCode"=null,"errorMessage"=null WHERE "status" IN ('QUEUED','RUNNING');
ALTER TABLE "LawsuitMonitor" ALTER COLUMN "creditsUsed" SET DEFAULT 0;
DELETE FROM "GlobalSetting" WHERE key IN ('odjud.settings','odjud.lastTest');
ALTER TABLE "Plan" ADD CONSTRAINT "Plan_monitoredLawsuits_nonnegative" CHECK ("monitoredLawsuits">=0);
-- Targets cannot refer to another tenant's process or instance.
CREATE UNIQUE INDEX "Matter_id_tenantId_monitoring_key" ON "Matter"(id,"tenantId");
CREATE UNIQUE INDEX "MatterInstance_id_tenantId_monitoring_key" ON "MatterInstance"(id,"tenantId");
ALTER TABLE "MonitoringTarget" ADD CONSTRAINT "MonitoringTarget_matter_tenant_fkey" FOREIGN KEY ("matterId","tenantId") REFERENCES "Matter"(id,"tenantId") ON DELETE CASCADE;
ALTER TABLE "MonitoringTarget" ADD CONSTRAINT "MonitoringTarget_instance_tenant_fkey" FOREIGN KEY ("instanceId","tenantId") REFERENCES "MatterInstance"(id,"tenantId") ON DELETE CASCADE;
