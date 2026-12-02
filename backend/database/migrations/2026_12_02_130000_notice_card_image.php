<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Imagem das Novidades (cards no fim do menu do app, no desenho dos cards de novidades do Chatwoot): o endereço da
 * imagem que aparece entre o texto e as ações, em geral a de um artigo do blog. Vazio nas faixas e nos cards sem imagem.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "PlatformNotice" ADD COLUMN IF NOT EXISTS "imageUrl" TEXT NOT NULL DEFAULT '';
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "PlatformNotice" DROP COLUMN IF EXISTS "imageUrl";
        SQL);
    }
};
