<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Audiências e eventos criados ao tratar publicação ficavam com `dueDate` nulo (defeito herdado do original, corrigido com
 * aprovação na §10.7 da revisão funcional). Preenche o dia de Brasília do início, como `POST /activities` grava, para que
 * entrem no resumo diário e nos filtros por data. Só toca linhas com `sourcePublicationId`, horário e `dueDate` nulo.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->update(<<<'SQL'
            UPDATE "Activity"
            SET "dueDate" = (("startAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo')::date
            WHERE "dueDate" IS NULL AND "startAt" IS NOT NULL AND "sourcePublicationId" IS NOT NULL AND type IN ('HEARING', 'EVENT')
        SQL);
    }

    public function down(): void
    {
        // Sem volta: antes da correção não havia como distinguir o dia preenchido aqui do informado depois.
    }
};
