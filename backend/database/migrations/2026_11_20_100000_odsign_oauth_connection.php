<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "Conectar com ODSign" (OAuth 2.0 com PKCE) no lugar do token da API colado à mão e do webhook por escritório
 * (docs/modulos/odsign.md, Conexão).
 *
 * - "OdsignConnection" perde o token `ods_...`, o segredo `whsec_...` e a URL do webhook e ganha o access token e o
 *   refresh token (cifrados com `Crypto`), a validade, os escopos, a conexão, a conta e o usuário do ODSign, o plano
 *   (a leitura de `GET /api/v1/account`, com a data) e quem conectou. Situações: ACTIVE, RECONNECT_REQUIRED (renovação
 *   recusada ou conexão antiga por token), ACCOUNT_INACTIVE (conta parada no ODSign), REVOKED (desfeita no ODSign) e
 *   DISCONNECTED (desconectada no Orvya, com as preferências guardadas).
 * - As conexões antigas viram RECONNECT_REQUIRED e perdem o token e os segredos; o espelho ("OdsignEnvelope"), os
 *   vínculos, o arquivamento automático e a conferência ("lastSyncAt", "syncedUntil") ficam.
 * - "OdsignOauthAttempt": cada tentativa de conexão (10 min), com o hash do `state`, o `code_verifier` cifrado, o
 *   escritório, o usuário e a sessão que começaram e a situação, para a janela de retorno e a tela que espera. RLS
 *   forçado por escritório; o retorno (sem escritório no contexto) acha a tentativa pelo papel administrativo.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "OdsignConnection" DROP CONSTRAINT IF EXISTS "OdsignConnection_status_check";
            UPDATE "OdsignConnection" SET "status" = 'RECONNECT_REQUIRED', "lastError" = 'A conexão por token da API saiu do Orvya. Conecte de novo com o botão Conectar com ODSign: os envelopes e os vínculos continuam.';
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "apiTokenEnc";
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "apiTokenLast4";
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "webhookSecretEnc";
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "webhookTokenEnc";
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "webhookTokenHash";
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "accessTokenEnc" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "accessTokenExpiresAt" TIMESTAMP(3);
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "refreshTokenEnc" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "scopes" JSONB NOT NULL DEFAULT '[]';
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "odsignConnectionId" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "odsignAccountId" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "odsignAccountName" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "odsignUserName" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "odsignUserEmail" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "odsignUserRole" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "plan" JSONB;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "connectedById" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "connectedAt" TIMESTAMP(3);
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "lastRefreshAt" TIMESTAMP(3);
            ALTER TABLE "OdsignConnection" ADD CONSTRAINT "OdsignConnection_status_check"
              CHECK ("status" IN ('ACTIVE', 'RECONNECT_REQUIRED', 'ACCOUNT_INACTIVE', 'REVOKED', 'DISCONNECTED'));
            CREATE UNIQUE INDEX IF NOT EXISTS "OdsignConnection_odsignConnectionId_key" ON "OdsignConnection" ("odsignConnectionId");

            CREATE TABLE IF NOT EXISTS "OdsignOauthAttempt" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "userId" TEXT NOT NULL,
              "sessionId" TEXT NOT NULL,
              "stateHash" TEXT NOT NULL,
              "verifierEnc" TEXT NOT NULL,
              "mode" TEXT NOT NULL DEFAULT 'CONNECT',
              "status" TEXT NOT NULL DEFAULT 'PENDING',
              "errorCode" TEXT,
              "result" JSONB,
              "pendingEnc" TEXT,
              "usedAt" TIMESTAMP(3),
              "completedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "OdsignOauthAttempt_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "OdsignOauthAttempt_mode_check" CHECK ("mode" IN ('CONNECT', 'SIGNUP', 'SWITCH')),
              CONSTRAINT "OdsignOauthAttempt_status_check" CHECK ("status" IN ('PENDING', 'CONFIRM', 'CONNECTED', 'CANCELED', 'FAILED'))
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "OdsignOauthAttempt_stateHash_key" ON "OdsignOauthAttempt" ("stateHash");
            CREATE INDEX IF NOT EXISTS "OdsignOauthAttempt_tenantId_createdAt_idx" ON "OdsignOauthAttempt" ("tenantId", "createdAt");
            ALTER TABLE "OdsignOauthAttempt" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "OdsignOauthAttempt" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "OdsignOauthAttempt";
            CREATE POLICY tenant_isolation ON "OdsignOauthAttempt" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "OdsignOauthAttempt" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "OdsignOauthAttempt" TO orvya_admin';
                EXECUTE 'DROP POLICY IF EXISTS platform_admin_access ON "OdsignOauthAttempt"';
                EXECUTE 'CREATE POLICY platform_admin_access ON "OdsignOauthAttempt" TO orvya_admin USING (true) WITH CHECK (true)';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        // As credenciais antigas (token e segredos) não voltam: a volta deixa as conexões para reconectar.
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "OdsignOauthAttempt";
            DROP INDEX IF EXISTS "OdsignConnection_odsignConnectionId_key";
            ALTER TABLE "OdsignConnection" DROP CONSTRAINT IF EXISTS "OdsignConnection_status_check";
            UPDATE "OdsignConnection" SET "status" = 'INVALID';
            ALTER TABLE "OdsignConnection" ADD CONSTRAINT "OdsignConnection_status_check" CHECK ("status" IN ('ACTIVE', 'INVALID'));
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "accessTokenEnc", DROP COLUMN IF EXISTS "accessTokenExpiresAt", DROP COLUMN IF EXISTS "refreshTokenEnc",
              DROP COLUMN IF EXISTS "scopes", DROP COLUMN IF EXISTS "odsignConnectionId", DROP COLUMN IF EXISTS "odsignAccountId", DROP COLUMN IF EXISTS "odsignAccountName",
              DROP COLUMN IF EXISTS "odsignUserName", DROP COLUMN IF EXISTS "odsignUserEmail", DROP COLUMN IF EXISTS "odsignUserRole", DROP COLUMN IF EXISTS "plan",
              DROP COLUMN IF EXISTS "connectedById", DROP COLUMN IF EXISTS "connectedAt", DROP COLUMN IF EXISTS "lastRefreshAt";
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "apiTokenEnc" TEXT NOT NULL DEFAULT '';
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "apiTokenLast4" TEXT NOT NULL DEFAULT '';
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "webhookSecretEnc" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "webhookTokenEnc" TEXT NOT NULL DEFAULT '';
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "webhookTokenHash" TEXT NOT NULL DEFAULT '';
        SQL);
    }
};
