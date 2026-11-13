<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Exclusão de envelope anulado no Orvya: a API do ODSign não exclui envelopes (nem tem lixeira), então o Orvya marca
 * a cópia local como excluída ("deletedAt", com quem excluiu) e ela sai das listas, dos contadores e dos detalhes. A
 * linha fica para a conferência com o ODSign não importar o envelope de novo.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "OdsignEnvelope" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
            ALTER TABLE "OdsignEnvelope" ADD COLUMN IF NOT EXISTS "deletedById" TEXT;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "OdsignEnvelope" DROP COLUMN IF EXISTS "deletedById";
            ALTER TABLE "OdsignEnvelope" DROP COLUMN IF EXISTS "deletedAt";
        SQL);
    }
};
