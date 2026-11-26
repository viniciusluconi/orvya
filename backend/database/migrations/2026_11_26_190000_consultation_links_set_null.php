<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Deixa as chaves compostas de documento, despesa e honorário para o atendimento com ON DELETE SET NULL,
 * como o `rls.sql` descreve (`nullable = true`).
 *
 * Numa instalação nova, o primeiro laço do `rls.sql` copia toda FK simples entre tabelas de escritório para uma
 * `*_tenant_fkey` sem ação de exclusão, e o laço seguinte, que traz o SET NULL, só cria a chave quando ela não
 * existe. Por isso as três chaves nasciam sem SET NULL fora da produção.
 *
 * - Chave já com SET NULL (a produção): não mexe.
 * - Chave sem SET NULL: recria com `ON DELETE SET NULL ("consultationId") DEFERRABLE INITIALLY DEFERRED`.
 * - Chave ausente (instalação nova, em que o `orvya:migrate` roda antes do `orvya:rls`): cria já certa, com o índice
 *   único que ela usa, e o `rls.sql` passa a encontrá-la pronta.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DO $$
            DECLARE tbl text; constraint_name text; current_def text;
            BEGIN
              CREATE UNIQUE INDEX IF NOT EXISTS "Consultation_tenant_id_key" ON "Consultation" ("tenantId", id);
              FOREACH tbl IN ARRAY ARRAY['Document', 'Expense', 'Honorary'] LOOP
                constraint_name := tbl || '_consultationId_tenant_fkey';
                SELECT pg_get_constraintdef(oid) INTO current_def FROM pg_constraint
                  WHERE conrelid = format('%I', tbl)::regclass AND conname = constraint_name;
                CONTINUE WHEN current_def LIKE '%ON DELETE SET NULL%';
                IF current_def IS NOT NULL THEN
                  EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', tbl, constraint_name);
                END IF;
                EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("tenantId", "consultationId") REFERENCES "Consultation" ("tenantId", id) ON DELETE SET NULL ("consultationId") DEFERRABLE INITIALLY DEFERRED', tbl, constraint_name);
              END LOOP;
            END $$;
        SQL);
    }

    public function down(): void
    {
        // Não volta à chave sem SET NULL, que divergia do rls.sql.
    }
};
