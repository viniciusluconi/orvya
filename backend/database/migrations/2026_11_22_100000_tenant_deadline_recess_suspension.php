<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Suspensão dos prazos de 20/12 a 20/01 (CPC, art. 220) nas sugestões de prazo das publicações, por escritório
 * ("Tenant"."deadlineRecessSuspension"). Ligada por padrão; o escritório desliga em Configurações › Escritório quando
 * atua em ritos com regra própria.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "deadlineRecessSuspension" BOOLEAN NOT NULL DEFAULT true;');
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "deadlineRecessSuspension";');
    }
};
