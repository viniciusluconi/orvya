<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Super Admins do Orvya como agentes do atende.orvya.net (Libredesk), sincronizados pelo LibredeskSyncService.
 *
 * - "User" ganha `libredeskAccess` (a opção "Acesso ao Libredesk" da Equipe Superadmin) e `libredeskRole` (a "Função
 *   Libredesk", pelo nome da função de lá, como Admin ou Agent). Só vale para quem é SUPER_ADMIN e está ativo.
 * - "LibredeskAgent": o vínculo de cada usuário com o agente que o Orvya criou ou adotou no Libredesk, e a situação da
 *   última sincronização. Fica de pé quando o usuário é excluído (`userId` nulo) para o agente ser desativado lá; o
 *   Orvya nunca mexe em agentes do Libredesk que não estejam aqui.
 *
 * Tabela de plataforma, sem "tenantId": fechada para o orvya_app e acessada só pelo orvya_admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "libredeskAccess" BOOLEAN NOT NULL DEFAULT false;
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "libredeskRole" TEXT;

            CREATE TABLE IF NOT EXISTS "LibredeskAgent" (
              "id" TEXT NOT NULL,
              "userId" TEXT,
              "agentId" INTEGER,
              "email" TEXT NOT NULL,
              "role" TEXT,
              "enabled" BOOLEAN NOT NULL DEFAULT false,
              "syncedAt" TIMESTAMP(3),
              "lastError" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "LibredeskAgent_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "LibredeskAgent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "LibredeskAgent_userId_key" ON "LibredeskAgent" ("userId");
            CREATE UNIQUE INDEX IF NOT EXISTS "LibredeskAgent_agentId_key" ON "LibredeskAgent" ("agentId");

            REVOKE ALL ON "LibredeskAgent" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "LibredeskAgent" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "LibredeskAgent" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "LibredeskAgent";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "libredeskRole";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "libredeskAccess";
        SQL);
    }
};
