<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Novidades do Super Admin (Configurações › Comunicação › Novidades): cards no fim do menu do app, junto do card do teste
 * grátis. Usam a tabela dos avisos ("PlatformNotice"), com o fechamento por usuário e a auditoria deles: "placement"
 * separa a faixa acima do cabeçalho (BANNER, os avisos de antes) do card do menu (CARD), e "title" é o título do card.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "PlatformNotice" ADD COLUMN IF NOT EXISTS "placement" TEXT NOT NULL DEFAULT 'BANNER';
            ALTER TABLE "PlatformNotice" ADD COLUMN IF NOT EXISTS "title" TEXT NOT NULL DEFAULT '';
            ALTER TABLE "PlatformNotice" DROP CONSTRAINT IF EXISTS "PlatformNotice_placement_check";
            ALTER TABLE "PlatformNotice" ADD CONSTRAINT "PlatformNotice_placement_check" CHECK ("placement" IN ('BANNER', 'CARD'));
            CREATE INDEX IF NOT EXISTS "PlatformNotice_placement_enabled_expiresAt_idx" ON "PlatformNotice" ("placement", "enabled", "expiresAt");
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP INDEX IF EXISTS "PlatformNotice_placement_enabled_expiresAt_idx";
            DELETE FROM "PlatformNotice" WHERE "placement" = 'CARD';
            ALTER TABLE "PlatformNotice" DROP CONSTRAINT IF EXISTS "PlatformNotice_placement_check";
            ALTER TABLE "PlatformNotice" DROP COLUMN IF EXISTS "placement";
            ALTER TABLE "PlatformNotice" DROP COLUMN IF EXISTS "title";
        SQL);
    }
};
