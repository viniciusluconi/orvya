<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Arquiva as 9 tabelas do Ops removido em 11/2026 (servidores, métricas, operações, alertas, verificações HTTP,
 * pilhas e abas do terminal), que ficaram no banco sem uso: vão para o esquema `arquivo_descontinuado`, sem as FKs
 * para tabelas vivas (apagar um usuário não depende delas), e os segredos cifrados dos agentes ("Server"."agentSecretEnc")
 * são apagados antes, porque não servem para mais nada. Decisão do dono em 18/11/2026: arquivar, não remover.
 *
 * ATENÇÃO: faça e confira o backup do banco antes de publicar a versão com esta migration.
 */
return new class extends Migration
{
    private const TABLES = ['Server', 'ServerMetric', 'OpsOperation', 'OpsAlertRule', 'OpsAlertEvent', 'OpsHttpCheck', 'OpsHttpCheckResult', 'OpsStack', 'CliTerminal'];

    public function up(): void
    {
        $db = DB::connection('owner');
        $list = implode(', ', array_map(static fn ($t) => "'$t'", self::TABLES));
        $db->unprepared(<<<SQL
            CREATE SCHEMA IF NOT EXISTS arquivo_descontinuado;
            REVOKE ALL ON SCHEMA arquivo_descontinuado FROM PUBLIC;
            DO \$\$ BEGIN
              IF to_regclass('public."Server"') IS NOT NULL THEN
                UPDATE public."Server" SET "agentSecretEnc" = NULL WHERE "agentSecretEnc" IS NOT NULL;
              END IF;
            END \$\$;
            DO \$\$
            DECLARE r record;
            BEGIN
              FOR r IN
                SELECT src.relname AS source, c.conname
                FROM pg_constraint c
                JOIN pg_class src ON src.oid = c.conrelid
                JOIN pg_class dst ON dst.oid = c.confrelid
                WHERE c.contype = 'f' AND src.relnamespace = 'public'::regnamespace
                  AND src.relname IN ($list) AND dst.relname NOT IN ($list)
              LOOP
                EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.source, r.conname);
              END LOOP;
            END \$\$;
        SQL);
        foreach (self::TABLES as $table) {
            $db->unprepared("DO \$\$ BEGIN IF to_regclass('public.\"$table\"') IS NOT NULL THEN ALTER TABLE public.\"$table\" SET SCHEMA arquivo_descontinuado; END IF; END \$\$;");
        }
    }

    public function down(): void
    {
        $db = DB::connection('owner');
        foreach (self::TABLES as $table) {
            $db->unprepared("DO \$\$ BEGIN IF to_regclass('arquivo_descontinuado.\"$table\"') IS NOT NULL THEN ALTER TABLE arquivo_descontinuado.\"$table\" SET SCHEMA public; END IF; END \$\$;");
        }
    }
};
