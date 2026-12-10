<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "CaptainUsage" ganha os tokens do cache do prompt: `cacheReadTokens` (lidos do cache, a 1/20 do preço da entrada no
 * Opus 5.5) e `cacheWriteTokens` (gravados no cache, a 1,25 vez). A Anthropic não os conta em `input_tokens`, então
 * sem estas colunas o custo das respostas ficaria subestimado.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainUsage" ADD COLUMN IF NOT EXISTS "cacheReadTokens" INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE "CaptainUsage" ADD COLUMN IF NOT EXISTS "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainUsage" DROP COLUMN IF EXISTS "cacheReadTokens";
            ALTER TABLE "CaptainUsage" DROP COLUMN IF EXISTS "cacheWriteTokens";
        SQL);
    }
};
