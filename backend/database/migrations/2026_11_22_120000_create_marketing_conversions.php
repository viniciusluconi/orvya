<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Saída de conversões para as plataformas de anúncio ("MarketingConversion"), pelo servidor e sem pixel: uma linha por
 * escritório, evento, referência e destino (Google Ads, Meta, Microsoft Ads), gravada depois do commit e entregue por
 * job (Meta) ou pelo arquivo de importação programada (Google Ads e Microsoft Ads). Com o destino desligado a linha nasce
 * DISABLED e nunca sai, nem quando o destino for ligado depois. RLS forçado por escritório (rls.sql).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "MarketingConversion" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "event" TEXT NOT NULL,
              "reference" TEXT NOT NULL,
              "destination" TEXT NOT NULL,
              "valueCents" BIGINT,
              "currency" TEXT NOT NULL DEFAULT 'BRL',
              "occurredAt" TIMESTAMP(3) NOT NULL,
              "clickKind" TEXT,
              "clickId" TEXT,
              "status" TEXT NOT NULL DEFAULT 'PENDING',
              "attempts" INTEGER NOT NULL DEFAULT 0,
              "lastResponse" TEXT,
              "sentAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "MarketingConversion_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "MarketingConversion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE,
              CONSTRAINT "MarketingConversion_event_check" CHECK ("event" IN ('cadastro', 'teste_iniciado', 'processos_importados', 'publicacao_tratada', 'pagamento_1', 'renovacao')),
              CONSTRAINT "MarketingConversion_destination_check" CHECK ("destination" IN ('GOOGLE_ADS', 'META', 'MICROSOFT_ADS')),
              CONSTRAINT "MarketingConversion_status_check" CHECK ("status" IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED', 'DISABLED'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "MarketingConversion_tenantId_event_reference_destination_key" ON "MarketingConversion" ("tenantId", "event", "reference", "destination");
            CREATE INDEX IF NOT EXISTS "MarketingConversion_destination_status_occurredAt_idx" ON "MarketingConversion" ("destination", "status", "occurredAt");
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('DROP TABLE IF EXISTS "MarketingConversion";');
    }
};
