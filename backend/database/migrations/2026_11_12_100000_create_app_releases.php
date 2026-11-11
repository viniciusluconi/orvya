<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Trocas de versão do aplicativo (Super Admin › Painel › Alterar versão). O painel grava o pedido e o agente de
 * redeploy no servidor (scripts/deploy-agent.sh, via systemd) faz o build, recria os contêineres e devolve a situação
 * e o log pela pasta compartilhada; a aplicação copia o resultado para cá.
 *
 * Tabela de plataforma, sem "tenantId": o rls.sql a fecha para o papel de runtime do escritório e só o orvya_admin a
 * lê e altera. O índice único parcial sobre `(true)` admite uma única troca aguardando o agente ou em andamento.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "AppRelease" (
              "id" TEXT NOT NULL,
              "version" TEXT NOT NULL,
              "previousVersion" TEXT,
              "notes" TEXT NOT NULL,
              "changes" JSONB NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'PENDING',
              "log" TEXT,
              "requestedById" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "startedAt" TIMESTAMP(3),
              "finishedAt" TIMESTAMP(3),
              CONSTRAINT "AppRelease_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "AppRelease_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "AppRelease_status_check" CHECK ("status" IN ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED', 'CANCELED'))
            );
            CREATE INDEX IF NOT EXISTS "AppRelease_createdAt_idx" ON "AppRelease" ("createdAt");
            CREATE UNIQUE INDEX IF NOT EXISTS "AppRelease_single_active_key" ON "AppRelease" ((true)) WHERE "status" IN ('PENDING', 'RUNNING');

            REVOKE ALL ON "AppRelease" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "AppRelease" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "AppRelease" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('DROP TABLE IF EXISTS "AppRelease";');
    }
};
