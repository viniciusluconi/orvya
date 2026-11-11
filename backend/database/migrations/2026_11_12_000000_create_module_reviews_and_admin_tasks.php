<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Revisões por IA (Super Admin › Funcionalidades) e tarefas do executor de revisões (teste do Claude Code e operações
 * de Git pedidas por um administrador). Tabelas de plataforma, sem "tenantId": o rls.sql as fecha para o papel de
 * runtime do escritório e só o orvya_admin as lê e altera.
 *
 * Exclusão mútua no banco: o índice único parcial sobre `(true)` admite uma única revisão na fila ou em andamento
 * (e uma única operação de Git ativa), e duas requisições simultâneas não passam — a segunda recebe violação de
 * unicidade, tratada como 409 pela aplicação.
 *
 * `requestedById` é TEXT com chave estrangeira para "User"."id" (cuid), como as demais tabelas do Orvya.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "ModuleReview" (
              "id" TEXT NOT NULL,
              "targetKey" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'QUEUED',
              "summary" TEXT,
              "findings" JSONB,
              "changedFiles" JSONB,
              "checks" JSONB,
              "log" TEXT,
              "usage" JSONB,
              "model" TEXT,
              "effort" TEXT,
              "mode" TEXT,
              "requestedById" TEXT,
              "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
              "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "heartbeatAt" TIMESTAMP(3),
              "startedAt" TIMESTAMP(3),
              "finishedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "ModuleReview_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "ModuleReview_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "ModuleReview_status_check" CHECK ("status" IN ('QUEUED', 'RUNNING', 'INTEGRO', 'NAO_INTEGRO', 'ERROR', 'CANCELED'))
            );
            CREATE INDEX IF NOT EXISTS "ModuleReview_targetKey_createdAt_idx" ON "ModuleReview" ("targetKey", "createdAt");
            CREATE INDEX IF NOT EXISTS "ModuleReview_status_idx" ON "ModuleReview" ("status");
            CREATE UNIQUE INDEX IF NOT EXISTS "ModuleReview_single_active_key" ON "ModuleReview" ((true)) WHERE "status" IN ('QUEUED', 'RUNNING');

            CREATE TABLE IF NOT EXISTS "AdminTask" (
              "id" TEXT NOT NULL,
              "kind" TEXT NOT NULL,
              "status" TEXT NOT NULL DEFAULT 'QUEUED',
              "input" JSONB,
              "result" JSONB,
              "error" TEXT,
              "requestedById" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "startedAt" TIMESTAMP(3),
              "finishedAt" TIMESTAMP(3),
              CONSTRAINT "AdminTask_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "AdminTask_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
              CONSTRAINT "AdminTask_status_check" CHECK ("status" IN ('QUEUED', 'RUNNING', 'DONE', 'FAILED'))
            );
            CREATE INDEX IF NOT EXISTS "AdminTask_status_createdAt_idx" ON "AdminTask" ("status", "createdAt");
            CREATE UNIQUE INDEX IF NOT EXISTS "AdminTask_single_git_key" ON "AdminTask" ((true)) WHERE "kind" LIKE 'git.%' AND "status" IN ('QUEUED', 'RUNNING');

            REVOKE ALL ON "ModuleReview", "AdminTask" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "ModuleReview", "AdminTask" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "ModuleReview", "AdminTask" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('DROP TABLE IF EXISTS "AdminTask"; DROP TABLE IF EXISTS "ModuleReview";');
    }
};
