<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Conta ODSign criada junto com o cadastro do escritório (docs/modulos/odsign.md, "Conta criada no cadastro"): o Orvya
 * chama o `POST /oauth/provision` do ODSign com os mesmos dados informados aqui e a área de Assinaturas eletrônicas já
 * nasce liberada, sem a janela de consentimento.
 *
 * "OdsignConnection" ganha a situação dessa criação: PENDING (na fila), DONE (conta criada ou vinculada),
 * EMAIL_TAKEN (o e-mail já tem conta no ODSign — a pessoa conecta pelo consentimento, com o motivo em
 * "provisionReason") e FAILED. As conexões feitas pelo botão Conectar com ODSign seguem com a coluna nula.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "provisionStatus" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "provisionReason" TEXT;
            ALTER TABLE "OdsignConnection" ADD COLUMN IF NOT EXISTS "provisionedAt" TIMESTAMP(3);
            ALTER TABLE "OdsignConnection" DROP CONSTRAINT IF EXISTS "OdsignConnection_provisionStatus_check";
            ALTER TABLE "OdsignConnection" ADD CONSTRAINT "OdsignConnection_provisionStatus_check"
              CHECK ("provisionStatus" IS NULL OR "provisionStatus" IN ('PENDING', 'DONE', 'EMAIL_TAKEN', 'FAILED'));
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "OdsignConnection" DROP CONSTRAINT IF EXISTS "OdsignConnection_provisionStatus_check";
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "provisionStatus";
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "provisionReason";
            ALTER TABLE "OdsignConnection" DROP COLUMN IF EXISTS "provisionedAt";
        SQL);
    }
};
