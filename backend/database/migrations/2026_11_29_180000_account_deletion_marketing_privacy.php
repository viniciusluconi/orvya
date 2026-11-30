<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Só acrescenta a coluna. Não altera nem apaga dados existentes.
        DB::connection('owner')->unprepared('ALTER TABLE "TenantAttribution" ADD COLUMN IF NOT EXISTS "measurementDisabledAt" TIMESTAMP(3);');
    }

    public function down(): void
    {
        if (DB::connection('owner')->table('TenantAttribution')->whereNotNull('measurementDisabledAt')->exists()) {
            throw new RuntimeException('O marcador de exclusão já está em uso. Removê-lo permitiria reativar a medição; revise o rollback antes.');
        }
        DB::connection('owner')->unprepared('ALTER TABLE "TenantAttribution" DROP COLUMN IF EXISTS "measurementDisabledAt";');
    }
};
