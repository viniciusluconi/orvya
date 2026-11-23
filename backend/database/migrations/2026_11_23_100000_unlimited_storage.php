<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Armazenamento ilimitado (11/2026): todos os planos e todos os escritórios, no teste grátis e fora dele, deixam de
 * ter cota de espaço. Saem a cota do plano ("Plan"."storageBytes"), o limite personalizado de armazenamento dos
 * escritórios (chave `storageBytes` de "Tenant"."customLimits") e o add-on "Armazenamento adicional (GB)"
 * (`EXTRA_STORAGE`), que não tem mais o que vender. O espaço usado ("Tenant"."storageUsedBytes") continua contado,
 * para o Super Admin acompanhar o consumo.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "Plan" DROP COLUMN IF EXISTS "storageBytes";
            UPDATE "Tenant" SET "customLimits" = NULLIF("customLimits" - 'storageBytes', '{}'::jsonb)
                WHERE jsonb_typeof("customLimits") = 'object' AND "customLimits" ? 'storageBytes';
            DELETE FROM "PlanAddon" WHERE type = 'EXTRA_STORAGE';
        SQL);
    }

    public function down(): void
    {
        // Sem volta automática: as cotas dos planos e os limites personalizados apagados não voltam.
    }
};
