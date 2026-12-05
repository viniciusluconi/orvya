<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Fórum e sala do fórum saem das atividades (05/12/2026, pedido do responsável): o app não os mostra nem os grava mais.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "Activity" DROP COLUMN IF EXISTS "courthouse", DROP COLUMN IF EXISTS "courtRoom";');
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "courthouse" TEXT, ADD COLUMN IF NOT EXISTS "courtRoom" TEXT;');
    }
};
