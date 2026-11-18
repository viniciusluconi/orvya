<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Convênios com CAAs, subseções da OAB e outras entidades ("Partner"): o código que vai no link (`?parceiro=`) e na
 * página /convenios/{codigo} do site, o cupom aplicado sozinho no checkout de quem chegou pelo convênio, o contato e
 * as condições (texto aprovado pelo dono). Tabela da plataforma, fora do alcance do runtime do escritório (rls.sql).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "Partner" (
              "id" TEXT NOT NULL,
              "code" TEXT NOT NULL,
              "name" TEXT NOT NULL,
              "kind" TEXT NOT NULL,
              "couponCode" TEXT,
              "contactName" TEXT,
              "contactEmail" TEXT,
              "contactPhone" TEXT,
              "conditions" TEXT,
              "isActive" BOOLEAN NOT NULL DEFAULT true,
              "createdById" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "Partner_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "Partner_kind_check" CHECK ("kind" IN ('CAA', 'SUBSECAO', 'OUTRO')),
              CONSTRAINT "Partner_code_check" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{2,29}$')
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "Partner_code_key" ON "Partner" ("code");
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('DROP TABLE IF EXISTS "Partner";');
    }
};
