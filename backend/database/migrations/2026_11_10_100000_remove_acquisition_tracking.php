<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remove o rastreamento de aquisição e o painel de consentimento de cookies que o liberava: visitantes,
 * fila de conversões da Meta, gatilhos de ativação e as colunas de origem, intenção, ativação e primeira compra do escritório.
 * As colunas `completedTenantId` e `completedUserId` de PendingSignup continuam: garantem a confirmação idempotente do cadastro.
 * As migrations SQL originais (database/sql/migrations) seguem intactas como histórico.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TRIGGER IF EXISTS acquisition_contact ON "Contact";
            DROP TRIGGER IF EXISTS acquisition_matter ON "Matter";
            DROP TRIGGER IF EXISTS acquisition_task ON "Activity";
            DROP FUNCTION IF EXISTS public.orvya_acquisition_activation();
            DROP TABLE IF EXISTS "ConversionOutbox", "AcquisitionVisitor" CASCADE;
            ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "acquisition", DROP COLUMN IF EXISTS "acquisitionVisitorId",
                DROP COLUMN IF EXISTS "acquisitionIntent", DROP COLUMN IF EXISTS "activatedAt", DROP COLUMN IF EXISTS "firstPurchaseAt";
        SQL);
    }

    public function down(): void
    {
        // Remoção definitiva: os dados de aquisição não são recriados.
    }
};
