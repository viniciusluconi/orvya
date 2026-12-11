<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Rotas de modelo e créditos do Captain (10/12/2026):
 *
 * - "CaptainUsage" ganha a rota que respondeu (`route`: STANDARD, STRONG, LIGHT ou FALLBACK), o custo real em dólares
 *   (`costUsd`, tokens vezes o preço do modelo) e os créditos cobrados do escritório (`credits`; zero na continuação
 *   depois de "Pode fazer", que não cobra de novo);
 * - o teto que o escritório põe no próprio consumo passa a ser em créditos: "monthlyActionLimit" vira
 *   "monthlyCreditLimit". O teto antigo era em respostas e não tem conversão: volta vazio.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainUsage" ADD COLUMN IF NOT EXISTS "route" TEXT;
            ALTER TABLE "CaptainUsage" ADD COLUMN IF NOT EXISTS "costUsd" NUMERIC(14,6) NOT NULL DEFAULT 0;
            ALTER TABLE "CaptainUsage" ADD COLUMN IF NOT EXISTS "credits" NUMERIC(14,3) NOT NULL DEFAULT 0;
            ALTER TABLE "CaptainAccount" DROP COLUMN IF EXISTS "monthlyActionLimit";
            ALTER TABLE "CaptainAccount" ADD COLUMN IF NOT EXISTS "monthlyCreditLimit" INTEGER;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainUsage" DROP COLUMN IF EXISTS "route";
            ALTER TABLE "CaptainUsage" DROP COLUMN IF EXISTS "costUsd";
            ALTER TABLE "CaptainUsage" DROP COLUMN IF EXISTS "credits";
            ALTER TABLE "CaptainAccount" DROP COLUMN IF EXISTS "monthlyCreditLimit";
            ALTER TABLE "CaptainAccount" ADD COLUMN IF NOT EXISTS "monthlyActionLimit" INTEGER;
        SQL);
    }
};
