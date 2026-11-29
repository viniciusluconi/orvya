<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Respostas novas das telas de acesso (29/11/2026): o tamanho da carteira de processos, perguntado no cadastro, e o
 * objetivo escolhido na configuração inicial (/boas-vindas). Ficam na pessoa e aparecem no Super Admin, ao lado do
 * "Como conheceu o Orvya".
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupProcessVolume" TEXT;
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupGoal" TEXT;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "User" DROP COLUMN IF EXISTS "signupGoal";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "signupProcessVolume";
        SQL);
    }
};
