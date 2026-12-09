<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "KNOWLEDGE" no registro de uso do Captain (08/12/2026): a geração das FAQs da base de conhecimento também é uma
 * ação paga, e o registro de uso é por funcionalidade.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainUsage" DROP CONSTRAINT IF EXISTS "CaptainUsage_feature_check";
            ALTER TABLE "CaptainUsage" ADD CONSTRAINT "CaptainUsage_feature_check"
              CHECK ("feature" IN ('EDITOR', 'PUBLICATIONS', 'MATTERS', 'COPILOT', 'KNOWLEDGE'));
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DELETE FROM "CaptainUsage" WHERE "feature" = 'KNOWLEDGE';
            ALTER TABLE "CaptainUsage" DROP CONSTRAINT IF EXISTS "CaptainUsage_feature_check";
            ALTER TABLE "CaptainUsage" ADD CONSTRAINT "CaptainUsage_feature_check"
              CHECK ("feature" IN ('EDITOR', 'PUBLICATIONS', 'MATTERS', 'COPILOT'));
        SQL);
    }
};
