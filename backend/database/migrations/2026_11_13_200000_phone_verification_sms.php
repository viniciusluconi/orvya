<?php

use Illuminate\Support\Facades\DB;
use Illuminate\Database\Migrations\Migration;

/**
 * Confirmação do celular por SMS (SMS+).
 *
 * - "User"."phone" / "phoneVerifiedAt": com o SMS+ ligado, o aplicativo só abre depois de o celular ser confirmado
 *   por SMS (cadastro, convite ou o próximo acesso de quem já tem conta). O papel de runtime do escritório não lê as
 *   colunas novas (rls.sql libera só id, nome, e-mail, apelido e último acesso).
 * - "PendingSignup"."channel": o código do cadastro sai por SMS (SMS+ ligado) ou por e-mail.
 * - "PasswordResetToken": a recuperação pela tela devolve um token de pedido ao navegador e confirma com um código de
 *   seis dígitos (HMAC) enviado por e-mail ou SMS; o link do e-mail continua valendo.
 * - "PhoneVerification": códigos de quem confirma ou troca o celular já logado.
 * - "SmsMessage": registro dos SMS enviados, sem o texto (que leva o código); o webhook do SMS+ atualiza o status.
 *
 * Tabelas de plataforma, sem "tenantId": fechadas para o orvya_app (também em rls.sql) e só o orvya_admin as acessa.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "phone" TEXT;
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "phoneVerifiedAt" TIMESTAMP(3);

            ALTER TABLE "PendingSignup" ADD COLUMN IF NOT EXISTS "channel" TEXT NOT NULL DEFAULT 'EMAIL';

            ALTER TABLE "PasswordResetToken" ADD COLUMN IF NOT EXISTS "requestTokenHash" TEXT;
            ALTER TABLE "PasswordResetToken" ADD COLUMN IF NOT EXISTS "codeHash" TEXT;
            ALTER TABLE "PasswordResetToken" ADD COLUMN IF NOT EXISTS "channel" TEXT NOT NULL DEFAULT 'EMAIL';
            ALTER TABLE "PasswordResetToken" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;
            CREATE UNIQUE INDEX IF NOT EXISTS "PasswordResetToken_requestTokenHash_key" ON "PasswordResetToken"("requestTokenHash");

            CREATE TABLE IF NOT EXISTS "PhoneVerification" (
              "id" TEXT NOT NULL,
              "userId" TEXT NOT NULL,
              "phone" TEXT NOT NULL,
              "codeHash" TEXT NOT NULL,
              "attempts" INTEGER NOT NULL DEFAULT 0,
              "expiresAt" TIMESTAMP(3) NOT NULL,
              "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "consumedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "PhoneVerification_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "PhoneVerification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
            );
            CREATE INDEX IF NOT EXISTS "PhoneVerification_userId_createdAt_idx" ON "PhoneVerification" ("userId", "createdAt");

            CREATE TABLE IF NOT EXISTS "SmsMessage" (
              "id" TEXT NOT NULL,
              "purpose" TEXT NOT NULL,
              "userId" TEXT,
              "phoneLast4" TEXT,
              "providerId" TEXT,
              "status" TEXT NOT NULL,
              "error" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "SmsMessage_pkey" PRIMARY KEY ("id")
            );
            CREATE INDEX IF NOT EXISTS "SmsMessage_createdAt_idx" ON "SmsMessage" ("createdAt");

            REVOKE ALL ON "PhoneVerification", "SmsMessage" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "PhoneVerification", "SmsMessage" FROM orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "PhoneVerification", "SmsMessage" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "SmsMessage";
            DROP TABLE IF EXISTS "PhoneVerification";
            DROP INDEX IF EXISTS "PasswordResetToken_requestTokenHash_key";
            ALTER TABLE "PasswordResetToken" DROP COLUMN IF EXISTS "attempts", DROP COLUMN IF EXISTS "channel", DROP COLUMN IF EXISTS "codeHash", DROP COLUMN IF EXISTS "requestTokenHash";
            ALTER TABLE "PendingSignup" DROP COLUMN IF EXISTS "channel";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "phoneVerifiedAt", DROP COLUMN IF EXISTS "phone";
        SQL);
    }
};
