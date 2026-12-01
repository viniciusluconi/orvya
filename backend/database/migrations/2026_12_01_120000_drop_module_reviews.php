<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Revisões por IA removidas (01/12/2026): a tabela "ModuleReview" sai, junto com as tarefas do executor que só serviam
 * à IA (teste do Claude Code, login e teste do Codex CLI, notas da versão geradas pela IA e referência do assistente)
 * e as configurações das integrações com a Anthropic e a OpenAI. O "AdminTask" fica para as operações de Git e as
 * notas da versão no CHANGELOG.md.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "ModuleReview";
            DELETE FROM "AdminTask" WHERE "kind" IN ('anthropic.test', 'codex.login', 'codex.test', 'release.notes', 'assistant.reference');
            DELETE FROM "GlobalSetting" WHERE key = 'ai.anthropic' OR key LIKE 'ai.anthropic.%' OR key = 'ai.openai' OR key LIKE 'ai.openai.%';
        SQL);
    }
};
