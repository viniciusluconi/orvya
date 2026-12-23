<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Chave `aiAnalysisOpenAi` em "FeatureFlag", desligada (removida em 12/2026: docs/modulos/descontinuados.md): libera, para todos ou por
 * escritório, os modelos da OpenAI escolhidos nas tarefas da análise com IA. Sem ela, essas tarefas usam o Claude Opus
 * 5.5 pela Anthropic e nenhum dado do escritório vai para a OpenAI.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            INSERT INTO "FeatureFlag" ("key", "description", "enabledGlobal", "updatedAt")
            VALUES ('aiAnalysisOpenAi', 'Modelos da OpenAI na análise com IA, pela chave de API de Integrações › OpenAI.', false, CURRENT_TIMESTAMP)
            ON CONFLICT ("key") DO NOTHING;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DELETE FROM "FeatureFlag" WHERE "key" = 'aiAnalysisOpenAi';
        SQL);
    }
};
