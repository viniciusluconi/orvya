<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Aceite dos avisos da conta no cadastro: o texto legal da tela de cadastro grava em "SupportConsent" a origem `SIGNUP`
 * (`OutreachConsent::SOURCES`, `OutreachService::signupConsent`), que a restrição criada em
 * 2026_11_18_100000_create_support_outreach não aceitava (só APP, WHATSAPP e TEAM). Sem esta migration, o insert falhava
 * e o aceite do cadastro não era gravado (a falha é engolida para não interromper o cadastro). Rodar de novo não muda nada.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "SupportConsent" DROP CONSTRAINT IF EXISTS "SupportConsent_source_check";
            ALTER TABLE "SupportConsent" ADD CONSTRAINT "SupportConsent_source_check" CHECK ("source" IN ('SIGNUP', 'APP', 'WHATSAPP', 'TEAM'));
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            -- NOT VALID: os aceites já gravados com SIGNUP ficam (são a prova do aceite); só as linhas novas são conferidas.
            ALTER TABLE "SupportConsent" DROP CONSTRAINT IF EXISTS "SupportConsent_source_check";
            ALTER TABLE "SupportConsent" ADD CONSTRAINT "SupportConsent_source_check" CHECK ("source" IN ('APP', 'WHATSAPP', 'TEAM')) NOT VALID;
        SQL);
    }
};
