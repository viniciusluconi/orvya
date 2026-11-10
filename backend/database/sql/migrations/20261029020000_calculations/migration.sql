-- CreateEnum
CREATE TYPE "IndexRole" AS ENUM ('CORRECTION', 'INTEREST_RATE', 'AUXILIARY');

-- CreateEnum
CREATE TYPE "IndexPeriodicity" AS ENUM ('MONTHLY', 'DAILY', 'EVENT');

-- CreateEnum
CREATE TYPE "IndexUnit" AS ENUM ('PCT_MONTH', 'PCT_DAY', 'PCT_YEAR');

-- CreateEnum
CREATE TYPE "IndexSyncTrigger" AS ENUM ('SCHEDULE', 'MANUAL', 'BACKFILL');

-- CreateEnum
CREATE TYPE "IndexSyncStatus" AS ENUM ('RUNNING', 'NO_CHANGE', 'UPDATED', 'REVISED', 'FAILED');

-- CreateEnum
CREATE TYPE "DebtCalculationStatus" AS ENUM ('DRAFT', 'COMPUTED', 'STALE');

-- CreateEnum
CREATE TYPE "CalcArticle523Mode" AS ENUM ('NONE', 'FINE', 'FINE_AND_FEES');

-- CreateEnum
CREATE TYPE "CalcItemKind" AS ENUM ('DEBIT', 'COST');

-- CreateTable
CREATE TABLE "IndexSource" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "homepage" TEXT,

    CONSTRAINT "IndexSource_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "MonetaryIndex" (
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "role" "IndexRole" NOT NULL,
    "periodicity" "IndexPeriodicity" NOT NULL,
    "unit" "IndexUnit" NOT NULL,
    "sourceCode" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "fallbackRef" TEXT,
    "firstDate" DATE NOT NULL,
    "coveredThrough" DATE,
    "autoSync" BOOLEAN NOT NULL DEFAULT true,
    "revisionWindowDays" INTEGER NOT NULL DEFAULT 400,
    "seriesVersion" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "MonetaryIndex_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "MonetaryIndexDependency" (
    "indexCode" TEXT NOT NULL,
    "dependsOn" TEXT NOT NULL,

    CONSTRAINT "MonetaryIndexDependency_pkey" PRIMARY KEY ("indexCode","dependsOn")
);

-- CreateTable
CREATE TABLE "MonetaryIndexValue" (
    "indexCode" TEXT NOT NULL,
    "refDate" DATE NOT NULL,
    "value" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonetaryIndexValue_pkey" PRIMARY KEY ("indexCode","refDate")
);

-- CreateTable
CREATE TABLE "MonetaryIndexValueHistory" (
    "id" TEXT NOT NULL,
    "indexCode" TEXT NOT NULL,
    "refDate" DATE NOT NULL,
    "oldValue" TEXT,
    "newValue" TEXT NOT NULL,
    "seriesVersion" INTEGER NOT NULL,
    "syncJobId" TEXT,
    "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MonetaryIndexValueHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CurrencyReform" (
    "startDate" DATE NOT NULL,
    "fromCurrency" TEXT NOT NULL,
    "toCurrency" TEXT NOT NULL,
    "divisor" TEXT NOT NULL,

    CONSTRAINT "CurrencyReform_pkey" PRIMARY KEY ("startDate")
);

-- CreateTable
CREATE TABLE "IndexSyncJob" (
    "id" TEXT NOT NULL,
    "indexCode" TEXT NOT NULL,
    "trigger" "IndexSyncTrigger" NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),
    "status" "IndexSyncStatus" NOT NULL,
    "requestUrl" TEXT,
    "payloadSha256" TEXT,
    "rowsInserted" INTEGER NOT NULL DEFAULT 0,
    "rowsRevised" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "IndexSyncJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DebtCalculation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "createdById" TEXT,
    "matterId" TEXT,
    "contactId" TEXT,
    "description" VARCHAR(400) NOT NULL DEFAULT '',
    "updateDate" DATE NOT NULL,
    "indexCode" TEXT NOT NULL,
    "deflate" BOOLEAN NOT NULL DEFAULT false,
    "interestRule" JSONB NOT NULL,
    "penalty" JSONB NOT NULL,
    "attorneyFee" JSONB NOT NULL,
    "article523" "CalcArticle523Mode" NOT NULL DEFAULT 'NONE',
    "freeFieldDescription" VARCHAR(100),
    "freeFieldValue" DECIMAL(17,2),
    "status" "DebtCalculationStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DebtCalculation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DebtCalculationItem" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "calculationId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "date" DATE,
    "value" DECIMAL(17,2),
    "interestFrom" DATE,
    "description" VARCHAR(50) NOT NULL DEFAULT '',
    "kind" "CalcItemKind" NOT NULL DEFAULT 'DEBIT',

    CONSTRAINT "DebtCalculationItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DebtCalculationResult" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "calculationId" TEXT NOT NULL,
    "computedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "engineVersion" TEXT NOT NULL,
    "inputSnapshot" JSONB NOT NULL,
    "resultJson" JSONB NOT NULL,
    "indexVersions" JSONB NOT NULL,
    "grandTotal" TEXT NOT NULL,
    "grandTotalDisplay" TEXT NOT NULL,

    CONSTRAINT "DebtCalculationResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalculationSyncState" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalculationSyncState_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "MonetaryIndexValueHistory_indexCode_refDate_idx" ON "MonetaryIndexValueHistory"("indexCode", "refDate");

-- CreateIndex
CREATE INDEX "IndexSyncJob_indexCode_startedAt_idx" ON "IndexSyncJob"("indexCode", "startedAt" DESC);

-- CreateIndex
CREATE INDEX "IndexSyncJob_startedAt_idx" ON "IndexSyncJob"("startedAt" DESC);

-- CreateIndex
CREATE INDEX "DebtCalculation_tenantId_updatedAt_idx" ON "DebtCalculation"("tenantId", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "DebtCalculation_tenantId_matterId_idx" ON "DebtCalculation"("tenantId", "matterId");

-- CreateIndex
CREATE INDEX "DebtCalculation_tenantId_contactId_idx" ON "DebtCalculation"("tenantId", "contactId");

-- CreateIndex
CREATE INDEX "DebtCalculation_matterId_idx" ON "DebtCalculation"("matterId");

-- CreateIndex
CREATE INDEX "DebtCalculation_contactId_idx" ON "DebtCalculation"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "DebtCalculation_id_tenantId_key" ON "DebtCalculation"("id", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "DebtCalculationItem_calculationId_seq_key" ON "DebtCalculationItem"("calculationId", "seq");

-- CreateIndex
CREATE INDEX "DebtCalculationResult_calculationId_computedAt_idx" ON "DebtCalculationResult"("calculationId", "computedAt" DESC);

-- AddForeignKey
ALTER TABLE "MonetaryIndex" ADD CONSTRAINT "MonetaryIndex_sourceCode_fkey" FOREIGN KEY ("sourceCode") REFERENCES "IndexSource"("code") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonetaryIndexDependency" ADD CONSTRAINT "MonetaryIndexDependency_indexCode_fkey" FOREIGN KEY ("indexCode") REFERENCES "MonetaryIndex"("code") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonetaryIndexDependency" ADD CONSTRAINT "MonetaryIndexDependency_dependsOn_fkey" FOREIGN KEY ("dependsOn") REFERENCES "MonetaryIndex"("code") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MonetaryIndexValue" ADD CONSTRAINT "MonetaryIndexValue_indexCode_fkey" FOREIGN KEY ("indexCode") REFERENCES "MonetaryIndex"("code") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IndexSyncJob" ADD CONSTRAINT "IndexSyncJob_indexCode_fkey" FOREIGN KEY ("indexCode") REFERENCES "MonetaryIndex"("code") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebtCalculation" ADD CONSTRAINT "DebtCalculation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebtCalculation" ADD CONSTRAINT "DebtCalculation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebtCalculation" ADD CONSTRAINT "DebtCalculation_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebtCalculation" ADD CONSTRAINT "DebtCalculation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebtCalculation" ADD CONSTRAINT "DebtCalculation_indexCode_fkey" FOREIGN KEY ("indexCode") REFERENCES "MonetaryIndex"("code") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebtCalculationItem" ADD CONSTRAINT "DebtCalculationItem_calculationId_tenantId_fkey" FOREIGN KEY ("calculationId", "tenantId") REFERENCES "DebtCalculation"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DebtCalculationResult" ADD CONSTRAINT "DebtCalculationResult_calculationId_tenantId_fkey" FOREIGN KEY ("calculationId", "tenantId") REFERENCES "DebtCalculation"("id", "tenantId") ON DELETE CASCADE ON UPDATE CASCADE;


INSERT INTO public."IndexSource" ("code", "name", "homepage") VALUES ('IBGE', 'IBGE', 'https://www.ibge.gov.br');

INSERT INTO public."IndexSource" ("code", "name", "homepage") VALUES ('FGV', 'FGV IBRE', 'https://portalibre.fgv.br');

INSERT INTO public."IndexSource" ("code", "name", "homepage") VALUES ('FIPE', 'FIPE', 'https://www.fipe.org.br');

INSERT INTO public."IndexSource" ("code", "name", "homepage") VALUES ('BCB', 'Banco Central do Brasil', 'https://www.bcb.gov.br');

INSERT INTO public."IndexSource" ("code", "name", "homepage") VALUES ('RULE', 'Regra ou série calculada', NULL);

INSERT INTO public."IndexSource" ("code", "name", "homepage") VALUES ('SEED', 'Carga manual', NULL);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('NONE', 'Sem correção', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'RULE', 'RULE:NONE', NULL, '1994-07-01', NULL, FALSE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IPC_IBGE', 'IPC-IBGE (extinto)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'SEED', 'SEED', NULL, '1986-03-01', NULL, FALSE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('SELIC_DIARIA', 'SELIC diária', 'INTEREST_RATE', 'DAILY', 'PCT_DAY', 'BCB', 'SGS:11', NULL, '1986-06-04', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('SELIC_META', 'Meta SELIC', 'AUXILIARY', 'EVENT', 'PCT_YEAR', 'BCB', 'SGS:432', NULL, '1999-03-05', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('CDI_DIARIO', 'CDI diário (% a.d.)', 'CORRECTION', 'DAILY', 'PCT_DAY', 'BCB', 'SGS:12', NULL, '1986-03-06', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('CDI_MENSAL', 'CDI mensal (% a.m.)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'RULE', 'DERIVED:CDI_DIARIO', 'SGS:4391', '1986-07-01', NULL, FALSE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IPCA_15', 'IPCA-15 (IBGE)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'IBGE', 'SIDRA:7062/v355/c315/7169', 'SGS:7478', '2000-05-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IPCA_E', 'IPCA-E (IBGE)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'RULE', 'DERIVED:IPCA_15', 'SGS:10764', '1992-01-01', NULL, FALSE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('TAXA_LEGAL', 'Taxa Legal', 'INTEREST_RATE', 'MONTHLY', 'PCT_MONTH', 'BCB', 'SGS:29543', 'DERIVED:RES_CMN_5171', '1995-03-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IPCA', 'IPCA (IBGE)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'IBGE', 'SIDRA:1737/v63', 'SGS:433', '1980-01-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('INPC', 'INPC (IBGE)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'IBGE', 'SIDRA:1736/v44', 'SGS:188', '1979-04-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IGP_M', 'IGP-M (FGV)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'FGV', 'SGS:189', NULL, '1989-06-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IPA_DI', 'IPA-DI (FGV)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'FGV', 'SGS:225', NULL, '1944-03-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IPC_DI', 'IPC-DI / IPC-Brasil (FGV)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'FGV', 'SGS:191', NULL, '1990-01-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IPC_FIPE', 'IPC-FIPE (FIPE)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'FIPE', 'SGS:193', 'MANUAL', '1939-02-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndex" ("code", "label", "role", "periodicity", "unit", "sourceCode", "sourceRef", "fallbackRef", "firstDate", "coveredThrough", "autoSync", "revisionWindowDays", "seriesVersion", "updatedAt") VALUES ('IGP_DI', 'IGP-DI (FGV)', 'CORRECTION', 'MONTHLY', 'PCT_MONTH', 'FGV', 'SGS:190', NULL, '1944-02-01', NULL, TRUE, 400, 0, CURRENT_TIMESTAMP);

INSERT INTO public."MonetaryIndexDependency" ("indexCode", "dependsOn") VALUES ('IPCA_E', 'IPCA_15');

INSERT INTO public."MonetaryIndexDependency" ("indexCode", "dependsOn") VALUES ('CDI_MENSAL', 'CDI_DIARIO');

INSERT INTO public."MonetaryIndexDependency" ("indexCode", "dependsOn") VALUES ('TAXA_LEGAL', 'SELIC_DIARIA');

INSERT INTO public."MonetaryIndexDependency" ("indexCode", "dependsOn") VALUES ('TAXA_LEGAL', 'IPCA_E');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1942-11-01', 'Réis', 'Cruzeiro (Cr$)', '1000');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1967-02-13', 'Cruzeiro (Cr$)', 'Cruzeiro Novo (NCr$)', '1000');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1970-05-15', 'Cruzeiro Novo (NCr$)', 'Cruzeiro (Cr$)', '1');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1986-02-28', 'Cruzeiro (Cr$)', 'Cruzado (Cz$)', '1000');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1989-01-16', 'Cruzado (Cz$)', 'Cruzado Novo (NCz$)', '1000');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1990-03-16', 'Cruzado Novo (NCz$)', 'Cruzeiro (Cr$)', '1');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1993-08-01', 'Cruzeiro (Cr$)', 'Cruzeiro Real (CR$)', '1000');

INSERT INTO public."CurrencyReform" ("startDate", "fromCurrency", "toCurrency", "divisor") VALUES ('1994-07-01', 'Cruzeiro Real (CR$)', 'Real (R$)', '2750');
