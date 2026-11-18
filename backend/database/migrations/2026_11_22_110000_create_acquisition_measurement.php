<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Medição da origem dos clientes, sem cookie e sem pixel (não é o módulo de aquisição removido em 10/11/2026):
 *
 * - "TenantAttribution": um registro por escritório com a origem que chegou pela URL ao cadastro (UTM, identificadores
 *   de clique do Google, da Meta e da Microsoft, convênio, indicação, cupom, página de entrada, domínio de referência e
 *   momento da chegada) e os marcos do funil (cadastro, teste, processos importados, primeira publicação tratada e
 *   primeiro pagamento). Tem "tenantId" com RLS forçado (rls.sql).
 * - "PlatformInvoice"."origin": a origem que chegou ao checkout (link de e-mail ou WhatsApp), para atribuir a compra à
 *   campanha que a provocou.
 * - "User"."adMeasurementOptOutAt": a oposição de quem não quer os próprios dados na medição de anúncios.
 * - "SiteHitDaily": visitas e cliques nos botões do site somados por dia (página, campanha, tipo de clique e domínio de
 *   referência), sem IP, sem navegador e sem identificador de pessoa.
 * - "MarketingSpend": o gasto mensal por canal, digitado no Super Admin, para o custo por cliente.
 *
 * As tabelas de plataforma ficam fora do alcance do papel de runtime do escritório (rls.sql).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "TenantAttribution" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "userId" TEXT,
              "channel" TEXT NOT NULL DEFAULT 'EMAIL',
              "utmSource" TEXT,
              "utmMedium" TEXT,
              "utmCampaign" TEXT,
              "utmTerm" TEXT,
              "utmContent" TEXT,
              "utmId" TEXT,
              "gclid" TEXT,
              "gbraid" TEXT,
              "wbraid" TEXT,
              "fbclid" TEXT,
              "msclkid" TEXT,
              "partnerCode" TEXT,
              "referralCode" TEXT,
              "couponCode" TEXT,
              "landingPage" TEXT,
              "referrerDomain" TEXT,
              "arrivedAt" TIMESTAMP(3),
              "signupAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "trialStartedAt" TIMESTAMP(3),
              "importedAt" TIMESTAMP(3),
              "importedMatters" INTEGER,
              "firstTreatedAt" TIMESTAMP(3),
              "firstPaidAt" TIMESTAMP(3),
              "firstPaidCents" BIGINT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "TenantAttribution_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "TenantAttribution_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE,
              CONSTRAINT "TenantAttribution_channel_check" CHECK ("channel" IN ('EMAIL', 'GOOGLE'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "TenantAttribution_tenantId_key" ON "TenantAttribution" ("tenantId");
            CREATE INDEX IF NOT EXISTS "TenantAttribution_signupAt_idx" ON "TenantAttribution" ("signupAt");

            ALTER TABLE "PlatformInvoice" ADD COLUMN IF NOT EXISTS "origin" JSONB;
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "adMeasurementOptOutAt" TIMESTAMP(3);

            CREATE TABLE IF NOT EXISTS "SiteHitDaily" (
              "day" DATE NOT NULL,
              "kind" TEXT NOT NULL,
              "path" TEXT NOT NULL,
              "button" TEXT NOT NULL DEFAULT '',
              "utmSource" TEXT NOT NULL DEFAULT '',
              "utmMedium" TEXT NOT NULL DEFAULT '',
              "utmCampaign" TEXT NOT NULL DEFAULT '',
              "clickType" TEXT NOT NULL DEFAULT '',
              "referrerDomain" TEXT NOT NULL DEFAULT '',
              "count" INTEGER NOT NULL DEFAULT 0,
              CONSTRAINT "SiteHitDaily_pkey" PRIMARY KEY ("day", "kind", "path", "button", "utmSource", "utmMedium", "utmCampaign", "clickType", "referrerDomain"),
              CONSTRAINT "SiteHitDaily_kind_check" CHECK ("kind" IN ('view', 'cta'))
            );

            CREATE TABLE IF NOT EXISTS "MarketingSpend" (
              "month" DATE NOT NULL,
              "channel" TEXT NOT NULL,
              "amountCents" BIGINT NOT NULL,
              "notes" TEXT,
              "updatedById" TEXT,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "MarketingSpend_pkey" PRIMARY KEY ("month", "channel"),
              CONSTRAINT "MarketingSpend_amount_check" CHECK ("amountCents" >= 0)
            );
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "MarketingSpend";
            DROP TABLE IF EXISTS "SiteHitDaily";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "adMeasurementOptOutAt";
            ALTER TABLE "PlatformInvoice" DROP COLUMN IF EXISTS "origin";
            DROP TABLE IF EXISTS "TenantAttribution";
        SQL);
    }
};
