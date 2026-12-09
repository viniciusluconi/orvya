<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Inteligência (effort) do Claude do escritório (04/12/2026): quanto o modelo raciocina antes de responder, escolhida
 * no cartão do Claude em Configurações › Captain. Nula: o padrão do modelo.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "CaptainAccount" ADD COLUMN IF NOT EXISTS "effort" TEXT;
            DO $$ BEGIN
              ALTER TABLE "CaptainAccount" ADD CONSTRAINT "CaptainAccount_effort_check" CHECK ("effort" IS NULL OR "effort" IN ('low', 'medium', 'high', 'xhigh', 'max'));
            EXCEPTION WHEN duplicate_object THEN NULL; END $$;
            SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "CaptainAccount" DROP CONSTRAINT IF EXISTS "CaptainAccount_effort_check"; ALTER TABLE "CaptainAccount" DROP COLUMN IF EXISTS "effort";');
    }
};
