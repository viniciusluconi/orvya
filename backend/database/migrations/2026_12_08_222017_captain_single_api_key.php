<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Captain com uma chave de API só (08/12/2026): sai a camada de motores do escritório.
 *
 * - "CaptainAccount" perde o provedor, o modelo, a inteligência, a chave do Claude e a conexão com o ChatGPT. Os
 *   segredos cifrados são apagados junto com as colunas; o banco está em fase de testes e não há migração de dados.
 * - "CaptainUsage" e "CaptainChatMessage" perdem o provedor: agora é sempre o Claude com a chave da plataforma.
 * - "GlobalSetting": o login do ChatGPT (`captain.chatgpt`) e a escolha de conta (`captain.officeProvider`) saem, e a
 *   política do escritório perde a lista de provedores liberados.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainAccount"
              DROP CONSTRAINT IF EXISTS "CaptainAccount_provider_check",
              DROP CONSTRAINT IF EXISTS "CaptainAccount_effort_check",
              DROP CONSTRAINT IF EXISTS "CaptainAccount_chatgptUserId_fkey";
            ALTER TABLE "CaptainAccount"
              DROP COLUMN IF EXISTS "provider",
              DROP COLUMN IF EXISTS "model",
              DROP COLUMN IF EXISTS "effort",
              DROP COLUMN IF EXISTS "claudeKeyEnc",
              DROP COLUMN IF EXISTS "claudeKeyLast4",
              DROP COLUMN IF EXISTS "claudeKeyCheckedAt",
              DROP COLUMN IF EXISTS "chatgptAccessEnc",
              DROP COLUMN IF EXISTS "chatgptRefreshEnc",
              DROP COLUMN IF EXISTS "chatgptExpiresAt",
              DROP COLUMN IF EXISTS "chatgptAccountId",
              DROP COLUMN IF EXISTS "chatgptEmail",
              DROP COLUMN IF EXISTS "chatgptPlan",
              DROP COLUMN IF EXISTS "chatgptUserId",
              DROP COLUMN IF EXISTS "chatgptConnectedAt",
              DROP COLUMN IF EXISTS "lastError",
              DROP COLUMN IF EXISTS "lastErrorAt";

            ALTER TABLE "CaptainUsage" DROP CONSTRAINT IF EXISTS "CaptainUsage_provider_check";
            ALTER TABLE "CaptainUsage" DROP COLUMN IF EXISTS "provider";

            ALTER TABLE "CaptainChatMessage" DROP COLUMN IF EXISTS "provider";

            UPDATE "GlobalSetting" SET "value" = "value" - ARRAY['chatgpt', 'officeProvider'] WHERE "key" = 'captain';
            UPDATE "GlobalSetting" SET "value" = "value" - 'providers' WHERE "key" = 'captain.office';
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainAccount"
              ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'CAPTAIN',
              ADD COLUMN IF NOT EXISTS "model" TEXT,
              ADD COLUMN IF NOT EXISTS "effort" TEXT,
              ADD COLUMN IF NOT EXISTS "claudeKeyEnc" TEXT,
              ADD COLUMN IF NOT EXISTS "claudeKeyLast4" TEXT,
              ADD COLUMN IF NOT EXISTS "claudeKeyCheckedAt" TIMESTAMPTZ(3),
              ADD COLUMN IF NOT EXISTS "chatgptAccessEnc" TEXT,
              ADD COLUMN IF NOT EXISTS "chatgptRefreshEnc" TEXT,
              ADD COLUMN IF NOT EXISTS "chatgptExpiresAt" TIMESTAMPTZ(3),
              ADD COLUMN IF NOT EXISTS "chatgptAccountId" TEXT,
              ADD COLUMN IF NOT EXISTS "chatgptEmail" TEXT,
              ADD COLUMN IF NOT EXISTS "chatgptPlan" TEXT,
              ADD COLUMN IF NOT EXISTS "chatgptUserId" TEXT,
              ADD COLUMN IF NOT EXISTS "chatgptConnectedAt" TIMESTAMPTZ(3),
              ADD COLUMN IF NOT EXISTS "lastError" TEXT,
              ADD COLUMN IF NOT EXISTS "lastErrorAt" TIMESTAMPTZ(3);
            ALTER TABLE "CaptainUsage" ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'CAPTAIN';
            ALTER TABLE "CaptainChatMessage" ADD COLUMN IF NOT EXISTS "provider" TEXT;
        SQL);
    }
};
