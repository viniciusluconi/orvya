-- Efí: certificado da API Pix (saldo e extrato), espelho local das cobranças e extrato da conta.

ALTER TABLE "FinancialAccount" ADD COLUMN "chargeCertificateEnc" TEXT;
ALTER TABLE "FinancialAccount" ADD COLUMN "chargeCertificateExpiresAt" TIMESTAMP(3);
ALTER TABLE "FinancialAccount" ADD COLUMN "chargeCertificateFingerprint" TEXT;
ALTER TABLE "FinancialAccount" ADD COLUMN "chargeSyncedAt" TIMESTAMP(3);
ALTER TABLE "FinancialAccount" ADD COLUMN "chargeSyncFrom" TEXT;
ALTER TABLE "FinancialAccount" ADD COLUMN "statementSyncedAt" TIMESTAMP(3);

CREATE TABLE "ProviderCharge" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "ref" TEXT,
    "contactId" TEXT,
    "status" TEXT NOT NULL,
    "billingType" TEXT NOT NULL,
    "carnetId" TEXT,
    "value" DECIMAL(14,2) NOT NULL,
    "dueDate" TEXT,
    "paidAt" TEXT,
    "providerCreatedAt" TEXT,
    "payerName" TEXT,
    "payerDocument" TEXT,
    "payment" JSONB NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProviderCharge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderCharge_accountId_externalId_key" ON "ProviderCharge"("accountId", "externalId");
CREATE INDEX "ProviderCharge_tenantId_accountId_dueDate_idx" ON "ProviderCharge"("tenantId", "accountId", "dueDate");

CREATE TABLE "ProviderStatementLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT,
    "counterpartName" TEXT,
    "counterpartDocMasked" TEXT,
    "counterpartBank" TEXT,
    "description" TEXT,
    "txid" TEXT,
    "endToEndId" TEXT,
    "raw" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProviderStatementLine_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProviderStatementLine_accountId_source_externalId_key" ON "ProviderStatementLine"("accountId", "source", "externalId");
CREATE INDEX "ProviderStatementLine_tenantId_accountId_occurredAt_idx" ON "ProviderStatementLine"("tenantId", "accountId", "occurredAt");
