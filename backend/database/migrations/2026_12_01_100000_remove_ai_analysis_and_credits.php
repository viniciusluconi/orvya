<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remoção da análise com IA dos escritórios e dos créditos da IA (01/12/2026), sem cópia dos dados. Desfaz o que
 * criaram 2026_11_25_100000_create_ai_analyses, 2026_11_25_140000_ai_analysis_drafting_case_law_protections,
 * 2026_11_26_100000_create_ai_credits e 2026_11_26_160000_ai_analysis_openai_flag:
 *
 * - Apaga as tabelas "AiAnalysis", "AiCreditBucket" e "AiCreditMovement" (com índices, restrições, políticas de RLS e
 *   permissões delas) e os gatilhos `AiAnalysis_*_tenant_restrict` que o rls.sql pôs em "Publication", "Matter",
 *   "Movement" e "Document" (eles consultam a tabela apagada a cada alteração ou exclusão do alvo).
 * - Apaga as colunas "Tenant"."aiAnalysisEnabled" e "Contact"."aiOptOut". "Matter"."judicialSecrecy" (segredo de
 *   justiça) fica: continua no cadastro e nos dados do processo.
 * - Apaga as chaves `aiAnalysis`, `aiAnalysisOpenAi` e `aiCredits` de "FeatureFlag" e das funções dos planos, e os
 *   ajustes `aiAnalysis.settings` e `aiCredits.settings` de "GlobalSetting".
 *
 * As faturas da plataforma de tipo AI_CREDITS e o registro de auditoria ficam como estão (histórico). Fatura de créditos
 * ainda em aberto (PENDING ou OVERDUE) impede a migration: o código já não a trata como pacote e ela passaria a contar
 * como fatura da assinatura (régua de cobrança, PAST_DUE). Cancele a cobrança no Asaas e no banco antes de publicar.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM "PlatformInvoice" WHERE "kind" = 'AI_CREDITS' AND "status" IN ('PENDING', 'OVERDUE')) THEN
                RAISE EXCEPTION 'Há faturas de créditos da IA (AI_CREDITS) em aberto: cancele no Asaas e no banco antes de publicar.';
              END IF;
            END $$;

            DROP TRIGGER IF EXISTS "AiAnalysis_publicationId_tenant_restrict" ON "Publication";
            DROP TRIGGER IF EXISTS "AiAnalysis_matterId_tenant_restrict" ON "Matter";
            DROP TRIGGER IF EXISTS "AiAnalysis_movementId_tenant_restrict" ON "Movement";
            DROP TRIGGER IF EXISTS "AiAnalysis_documentId_tenant_restrict" ON "Document";

            DROP TABLE IF EXISTS "AiCreditMovement" CASCADE;
            DROP TABLE IF EXISTS "AiCreditBucket" CASCADE;
            DROP TABLE IF EXISTS "AiAnalysis" CASCADE;

            ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "aiAnalysisEnabled";
            ALTER TABLE "Contact" DROP COLUMN IF EXISTS "aiOptOut";

            DELETE FROM "FeatureFlag" WHERE "key" IN ('aiAnalysis', 'aiAnalysisOpenAi', 'aiCredits');
            UPDATE "Plan" SET features = features - 'aiAnalysis' - 'aiAnalysisOpenAi' - 'aiCredits'
              WHERE jsonb_typeof(features) = 'object' AND features ?| ARRAY['aiAnalysis', 'aiAnalysisOpenAi', 'aiCredits'];
            DELETE FROM "GlobalSetting" WHERE key IN ('aiAnalysis.settings', 'aiCredits.settings');
        SQL);
    }

    public function down(): void
    {
        // As análises, os créditos e os ajustes apagados não voltam: a funcionalidade foi removida.
    }
};
