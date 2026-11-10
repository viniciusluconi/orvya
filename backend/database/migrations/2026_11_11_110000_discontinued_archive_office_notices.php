<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Registro do aviso enviado a cada escritório com dados em `arquivo_descontinuado` (assinatura digital, certificados A1,
 * intimações eletrônicas): data do aviso, prazo de 90 dias para pedir a exportação e quantos administradores receberam.
 * O expurgo (`orvya:expurgar-arquivo-descontinuado`) só roda depois do prazo de todos os escritórios avisados.
 * As tabelas do arquivo deixam de forçar RLS: o runtime não as acessa, o orvya_admin já ignora o RLS e, com o dono
 * sem SUPERUSER (banco gerenciado), o expurgo veria as tabelas vazias e apagaria o esquema deixando os arquivos órfãos.
 * Sem o esquema (instalação que já expurgou), não faz nada.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DO $$
            DECLARE r record;
            BEGIN
              IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'arquivo_descontinuado') THEN
                CREATE TABLE IF NOT EXISTS arquivo_descontinuado."AvisoEscritorio" (
                  "tenantId" TEXT PRIMARY KEY,
                  "avisadoEm" TIMESTAMPTZ NOT NULL DEFAULT now(),
                  prazo TIMESTAMPTZ NOT NULL,
                  destinatarios INTEGER NOT NULL DEFAULT 0
                );
                REVOKE ALL ON arquivo_descontinuado."AvisoEscritorio" FROM PUBLIC, orvya_app;
                GRANT SELECT, INSERT, DELETE ON arquivo_descontinuado."AvisoEscritorio" TO orvya_admin;
                FOR r IN SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'arquivo_descontinuado'::regnamespace AND c.relkind = 'r' AND c.relforcerowsecurity LOOP
                  EXECUTE format('ALTER TABLE arquivo_descontinuado.%I NO FORCE ROW LEVEL SECURITY', r.relname);
                END LOOP;
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        // Sem volta automática: o registro do aviso é a prova de que o escritório foi informado.
    }
};
