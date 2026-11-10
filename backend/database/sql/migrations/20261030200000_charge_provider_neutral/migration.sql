-- Cobranças do escritório (A2) independentes do provedor (Efí Bank ao lado do Asaas). Só renomeia: os dados
-- são preservados e as cobranças/credenciais existentes ficam marcadas como ASAAS. A cobrança da plataforma
-- (A1: Subscription, PlatformInvoice, ReconciliationItem) continua exclusiva do Asaas e não muda.

-- FinancialAccount: credencial e situação do provedor de cobrança da conta.
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasEnabled" TO "chargeEnabled";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasApiKeyEnc" TO "chargeCredentialsEnc";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasWalletId" TO "chargeWalletId";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasEnvironment" TO "chargeEnvironment";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasKeyLast4" TO "chargeKeyLast4";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasStatus" TO "chargeStatus";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasWebhookId" TO "chargeWebhookId";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasWebhookTokenHash" TO "chargeWebhookTokenHash";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasCredentialedAt" TO "chargeCredentialedAt";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasLastCheckAt" TO "chargeLastCheckAt";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasLastEventAt" TO "chargeLastEventAt";
ALTER TABLE "FinancialAccount" RENAME COLUMN "asaasSettings" TO "chargeSettings";
ALTER TABLE "FinancialAccount" ADD COLUMN "chargeProvider" TEXT;
UPDATE "FinancialAccount" SET "chargeProvider" = 'ASAAS'
  WHERE "chargeEnabled" OR "chargeCredentialsEnc" IS NOT NULL OR "chargeEnvironment" IS NOT NULL OR "chargeWebhookTokenHash" IS NOT NULL;

-- FinancialEntry: cobrança emitida a partir do lançamento.
ALTER TABLE "FinancialEntry" RENAME COLUMN "asaasPaymentId" TO "chargeExternalId";
ALTER TABLE "FinancialEntry" RENAME COLUMN "asaasStatus" TO "chargeStatus";
ALTER TABLE "FinancialEntry" RENAME COLUMN "asaasBillingType" TO "chargeBillingType";
ALTER TABLE "FinancialEntry" RENAME COLUMN "asaasInvoiceUrl" TO "chargeUrl";
ALTER TABLE "FinancialEntry" RENAME COLUMN "asaasPaidValue" TO "chargePaidValue";
ALTER TABLE "FinancialEntry" RENAME COLUMN "asaasNetValue" TO "chargeNetValue";
ALTER TABLE "FinancialEntry" RENAME COLUMN "asaasLastEventAt" TO "chargeLastEventAt";
ALTER TABLE "FinancialEntry" ADD COLUMN "chargeProvider" TEXT;
UPDATE "FinancialEntry" SET "chargeProvider" = 'ASAAS' WHERE "chargeExternalId" IS NOT NULL;
ALTER INDEX "FinancialEntry_tenantId_asaasPaymentId_idx" RENAME TO "FinancialEntry_tenantId_chargeExternalId_idx";

-- Bill: cobrança emitida a partir da fatura.
ALTER TABLE "Bill" RENAME COLUMN "asaasPaymentId" TO "chargeExternalId";
ALTER TABLE "Bill" RENAME COLUMN "asaasStatus" TO "chargeStatus";
ALTER TABLE "Bill" RENAME COLUMN "asaasLastEventAt" TO "chargeLastEventAt";
ALTER TABLE "Bill" RENAME COLUMN "asaasInvoiceUrl" TO "chargeUrl";
ALTER TABLE "Bill" ADD COLUMN "chargeProvider" TEXT;
UPDATE "Bill" SET "chargeProvider" = 'ASAAS' WHERE "chargeExternalId" IS NOT NULL;

-- AsaasCustomerLink → ProviderCustomerLink (o vínculo passa a indicar o provedor).
ALTER TABLE "AsaasCustomerLink" RENAME TO "ProviderCustomerLink";
ALTER TABLE "ProviderCustomerLink" RENAME CONSTRAINT "AsaasCustomerLink_pkey" TO "ProviderCustomerLink_pkey";
ALTER TABLE "ProviderCustomerLink" RENAME COLUMN "asaasCustomerId" TO "externalCustomerId";
ALTER TABLE "ProviderCustomerLink" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'ASAAS';
ALTER INDEX "AsaasCustomerLink_tenantId_idx" RENAME TO "ProviderCustomerLink_tenantId_idx";
DROP INDEX "AsaasCustomerLink_accountId_contactId_key";
CREATE UNIQUE INDEX "ProviderCustomerLink_accountId_provider_contactId_key" ON "ProviderCustomerLink"("accountId", "provider", "contactId");

-- FKs compostas de escritório criadas pelo rls.sql (db:rls): renomeia para o rls.sql reconhecê-las e não duplicar.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AsaasCustomerLink_accountId_tenant_fkey') THEN
    ALTER TABLE "ProviderCustomerLink" RENAME CONSTRAINT "AsaasCustomerLink_accountId_tenant_fkey" TO "ProviderCustomerLink_accountId_tenant_fkey";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AsaasCustomerLink_contactId_tenant_fkey') THEN
    ALTER TABLE "ProviderCustomerLink" RENAME CONSTRAINT "AsaasCustomerLink_contactId_tenant_fkey" TO "ProviderCustomerLink_contactId_tenant_fkey";
  END IF;
END $$;
