<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Situação da última captura de cada pesquisa em diários (cron `searchApi.publications`). A falha da consulta ao DJEN
 * ficava só no log do serviço; agora o escritório vê em Configurar publicações. A falha não avança `lastSyncAt`, então o
 * período é lido de novo na rodada seguinte. Colunas opcionais: nada a preencher nas pesquisas existentes.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "PublicationSearch" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
            ALTER TABLE "PublicationSearch" ADD COLUMN IF NOT EXISTS "lastErrorAt" TIMESTAMP(3);
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "PublicationSearch" DROP COLUMN IF EXISTS "lastError", DROP COLUMN IF EXISTS "lastErrorAt";');
    }
};
