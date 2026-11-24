<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Envio das conversões do Google Ads pela Data Manager API ("MarketingConversion"), além do arquivo de importação
 * programada:
 * - "clickAt": o momento do clique de anúncio (a chegada com o gclid, gbraid ou wbraid), para a espera de 6 horas que o
 *   Google exige antes de receber a conversão e para a janela de 90 dias contada do clique;
 * - "nextAttemptAt": quando a linha volta a ser enviada (espera crescente entre tentativas) ou, depois de aceita, quando
 *   o resultado do processamento é consultado;
 * - "requestId": o identificador da requisição aceita pela Data Manager API, para consultar o processamento;
 * - "confirmedAt": quando o Google confirmou o processamento sem erro;
 * - situação EXCLUDED: a linha ficou fora do envio depois de gravada (oposição à medição feita antes do envio).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "MarketingConversion" ADD COLUMN IF NOT EXISTS "clickAt" TIMESTAMP(3);
            ALTER TABLE "MarketingConversion" ADD COLUMN IF NOT EXISTS "nextAttemptAt" TIMESTAMP(3);
            ALTER TABLE "MarketingConversion" ADD COLUMN IF NOT EXISTS "requestId" TEXT;
            ALTER TABLE "MarketingConversion" ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3);
            ALTER TABLE "MarketingConversion" DROP CONSTRAINT IF EXISTS "MarketingConversion_status_check";
            ALTER TABLE "MarketingConversion" ADD CONSTRAINT "MarketingConversion_status_check" CHECK ("status" IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED', 'DISABLED', 'EXCLUDED'));
            CREATE INDEX IF NOT EXISTS "MarketingConversion_destination_status_nextAttemptAt_idx" ON "MarketingConversion" ("destination", "status", "nextAttemptAt");
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP INDEX IF EXISTS "MarketingConversion_destination_status_nextAttemptAt_idx";
            ALTER TABLE "MarketingConversion" DROP CONSTRAINT IF EXISTS "MarketingConversion_status_check";
            UPDATE "MarketingConversion" SET "status" = 'DISABLED' WHERE "status" = 'EXCLUDED';
            ALTER TABLE "MarketingConversion" ADD CONSTRAINT "MarketingConversion_status_check" CHECK ("status" IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED', 'DISABLED'));
            ALTER TABLE "MarketingConversion" DROP COLUMN IF EXISTS "confirmedAt";
            ALTER TABLE "MarketingConversion" DROP COLUMN IF EXISTS "requestId";
            ALTER TABLE "MarketingConversion" DROP COLUMN IF EXISTS "nextAttemptAt";
            ALTER TABLE "MarketingConversion" DROP COLUMN IF EXISTS "clickAt";
        SQL);
    }
};
