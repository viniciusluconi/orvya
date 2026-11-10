<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Descontinua a assinatura digital de documentos, os certificados A1 do escritório, as intimações eletrônicas
 * individuais (modalidade INTIMACAO das publicações) e o WhatsApp, sem apagar dados de usuários.
 *
 * - Envelopes, signatários, campos, artefatos, fotos de documento, evidências e certificados A1 saem do esquema
 *   `public` para `arquivo_descontinuado`, com as FKs para tabelas vivas desligadas: excluir um documento ou
 *   limpar o escritório não leva mais evidências por cascata. Os arquivos no armazenamento ficam onde estão.
 * - As pesquisas INTIMACAO são copiadas para `arquivo_descontinuado."PublicationSearchIntimacao"`, com os IDs das
 *   publicações que capturaram; as publicações continuam e só perdem o vínculo com a pesquisa.
 * - O espaço dos arquivos arquivados deixa de contar na cota, exceto a via assinada ainda ativa como documento.
 * - Configuração sem dados de usuário é removida: colunas e add-on dos planos, flag, preferências, regra de alerta,
 *   e-mails pendentes, links de notificação e a chave do Google Maps, usada só para enriquecer as evidências.
 *
 * O expurgo definitivo (tabelas e arquivos) é separado e manual: `php artisan orvya:expurgar-arquivo-descontinuado`.
 * As migrations SQL originais (database/sql/migrations) seguem intactas como histórico.
 */
return new class extends Migration
{
    private const SIGNATURE_TABLES = [
        'SignatureEnvelope', 'SignatureEnvelopeDocument', 'SignatureSigner', 'SignatureField',
        'SignatureArtifact', 'SignatureIdPhoto', 'SignatureEvidence',
    ];

    private const SIGNATURE_TYPES = [
        'SignatureEnvelopeStatus', 'SignatureSignerStatus', 'SignatureDelivery', 'SignatureFieldType',
        'SignatureArtifactKind', 'SignatureIdPhotoSide', 'SignatureSealStatus',
    ];

    public function up(): void
    {
        $db = DB::connection('owner');
        $archived = [...self::SIGNATURE_TABLES, 'DigitalCertificate'];
        $list = implode(',', array_map(static fn ($t) => "'$t'", $archived));

        $db->unprepared(<<<'SQL'
            CREATE SCHEMA IF NOT EXISTS arquivo_descontinuado;
            REVOKE ALL ON SCHEMA arquivo_descontinuado FROM PUBLIC;
            COMMENT ON SCHEMA arquivo_descontinuado IS 'Dados preservados de recursos descontinuados em 11/2026 (assinatura digital, certificados A1 do escritório, intimações eletrônicas). Somente leitura; expurgo: php artisan orvya:expurgar-arquivo-descontinuado.';
            CREATE TABLE IF NOT EXISTS arquivo_descontinuado."Arquivamento" (
                recurso TEXT PRIMARY KEY,
                tabelas TEXT[] NOT NULL,
                "arquivadoEm" TIMESTAMPTZ NOT NULL DEFAULT now()
            );
        SQL);

        // O espaço só deixa de contar na cota depois de conferidas as vias assinadas ainda ativas como documento.
        $db->unprepared(<<<'SQL'
            DO $$
            BEGIN
              IF to_regclass('public."SignatureArtifact"') IS NOT NULL THEN
                UPDATE "Tenant" t SET "storageUsedBytes" = GREATEST(0, t."storageUsedBytes" - x.bytes)
                FROM (
                  SELECT "tenantId", SUM(bytes)::bigint AS bytes FROM (
                    SELECT a."tenantId", a."sizeBytes"::bigint AS bytes FROM "SignatureArtifact" a
                    WHERE NOT EXISTS (SELECT 1 FROM "Document" d WHERE d."storageKey" = a."storageKey" AND d."deletedAt" IS NULL)
                    UNION ALL
                    SELECT p."tenantId", p."size"::bigint FROM "SignatureIdPhoto" p
                  ) s GROUP BY "tenantId"
                ) x
                WHERE x."tenantId" = t.id;
              END IF;
            END $$;
        SQL);

        // FKs para tabelas vivas (Tenant, Document, User...) saem; as internas do arquivo ficam.
        $db->unprepared(<<<SQL
            DO \$\$
            DECLARE r record;
            BEGIN
              FOR r IN
                SELECT src.relname AS source, c.conname
                FROM pg_constraint c
                JOIN pg_class src ON src.oid = c.conrelid
                JOIN pg_class dst ON dst.oid = c.confrelid
                WHERE c.contype = 'f' AND src.relnamespace = 'public'::regnamespace
                  AND src.relname IN ($list) AND dst.relname NOT IN ($list)
              LOOP
                EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.source, r.conname);
              END LOOP;
            END \$\$;
        SQL);

        foreach ($archived as $table) {
            $db->unprepared("DO \$\$ BEGIN IF to_regclass('public.\"$table\"') IS NOT NULL THEN ALTER TABLE public.\"$table\" SET SCHEMA arquivo_descontinuado; END IF; END \$\$;");
        }
        foreach (self::SIGNATURE_TYPES as $type) {
            $db->unprepared("DO \$\$ BEGIN IF to_regtype('public.\"$type\"') IS NOT NULL THEN ALTER TYPE public.\"$type\" SET SCHEMA arquivo_descontinuado; END IF; END \$\$;");
        }
        // Os gatilhos de imutabilidade seguem valendo no arquivo, resolvendo as tabelas no esquema novo.
        foreach (['signature_evidence_immutable', 'signature_fields_frozen'] as $fn) {
            $db->unprepared(<<<SQL
                DO \$\$ BEGIN
                  IF to_regprocedure('public.$fn()') IS NOT NULL THEN
                    ALTER FUNCTION public.$fn() SET SCHEMA arquivo_descontinuado;
                    ALTER FUNCTION arquivo_descontinuado.$fn() SET search_path = arquivo_descontinuado, pg_catalog;
                  END IF;
                END \$\$;
            SQL);
        }

        $db->unprepared(<<<'SQL'
            -- Intimações eletrônicas individuais: cópia das pesquisas, com as publicações que elas capturaram.
            CREATE TABLE IF NOT EXISTS arquivo_descontinuado."PublicationSearchIntimacao" AS
                SELECT s.*, ARRAY(SELECT p.id FROM "Publication" p WHERE p."searchId" = s.id ORDER BY p.id) AS "publicationIds"
                FROM "PublicationSearch" s WHERE s.kind = 'INTIMACAO';
            DO $$ BEGIN
              IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'arquivo_descontinuado."PublicationSearchIntimacao"'::regclass AND contype = 'p') THEN
                ALTER TABLE arquivo_descontinuado."PublicationSearchIntimacao" ADD PRIMARY KEY (id);
              END IF;
            END $$;
            DELETE FROM "PublicationSearch" WHERE kind = 'INTIMACAO';
            ALTER TABLE "PublicationSearch" DROP COLUMN IF EXISTS "courtCodes";
            ALTER TABLE "PublicationSearch" DROP CONSTRAINT IF EXISTS "PublicationSearch_kind_check";
            ALTER TABLE "PublicationSearch" ADD CONSTRAINT "PublicationSearch_kind_check" CHECK (kind = 'DIARIO');

            INSERT INTO arquivo_descontinuado."Arquivamento" (recurso, tabelas) VALUES
                ('assinatura-digital', ARRAY['SignatureEnvelope', 'SignatureEnvelopeDocument', 'SignatureSigner', 'SignatureField', 'SignatureArtifact', 'SignatureIdPhoto', 'SignatureEvidence']),
                ('certificados-a1-escritorio', ARRAY['DigitalCertificate']),
                ('intimacoes-eletronicas', ARRAY['PublicationSearchIntimacao'])
            ON CONFLICT (recurso) DO NOTHING;

            -- Só a plataforma lê o arquivo (exportação manual e expurgo); o runtime dos escritórios não o vê.
            REVOKE ALL ON ALL TABLES IN SCHEMA arquivo_descontinuado FROM PUBLIC, orvya_app, orvya_admin;
            GRANT USAGE ON SCHEMA arquivo_descontinuado TO orvya_admin;
            GRANT SELECT, DELETE ON ALL TABLES IN SCHEMA arquivo_descontinuado TO orvya_admin;
            REVOKE DELETE ON arquivo_descontinuado."Arquivamento" FROM orvya_admin;

            -- Planos: cota de envios de assinatura, WhatsApp incluso, recurso e add-on.
            ALTER TABLE "Plan" DROP COLUMN IF EXISTS "maxSignatureSends", DROP COLUMN IF EXISTS "whatsappEnabled";
            UPDATE "Plan" SET features = features - 'signatures' WHERE jsonb_typeof(features) = 'object' AND features ? 'signatures';
            UPDATE "Tenant" SET "customLimits" = "customLimits" - 'maxSignatureSends'
                WHERE jsonb_typeof("customLimits") = 'object' AND "customLimits" ? 'maxSignatureSends';
            DELETE FROM "PlanAddon" WHERE type = 'WHATSAPP_INTEGRATION';
            DELETE FROM "FeatureFlag" WHERE key IN ('whatsapp', 'signatures');

            -- Preferências de notificação e notificações que apontavam para envelopes.
            UPDATE "UserPreference" SET "notificationPrefs" = ("notificationPrefs" #- '{email,signatures}') #- '{inApp,signatures}'
                WHERE jsonb_typeof("notificationPrefs") = 'object'
                  AND ("notificationPrefs" #> '{email,signatures}' IS NOT NULL OR "notificationPrefs" #> '{inApp,signatures}' IS NOT NULL);
            UPDATE "Alert" SET link = NULL WHERE link LIKE '/app/assinaturas%';

            -- Operação: alerta de validade do certificado do selo e e-mails de assinatura ainda não entregues.
            DELETE FROM "OpsAlertEvent" WHERE "ruleId" IN (SELECT id FROM "OpsAlertRule" WHERE metric = 'signature_expiry');
            DELETE FROM "OpsAlertRule" WHERE metric = 'signature_expiry';
            UPDATE "OutboundMessage" SET status = 'CANCELED', "error" = 'Assinatura digital removida'
                WHERE template LIKE 'signature.%' AND status IN ('QUEUED', 'FAILED', 'SENDING');
            DELETE FROM "GlobalSetting" WHERE key IN ('maps.google', 'maps.google.lastTest');
        SQL);
    }

    public function down(): void
    {
        // Sem volta automática: os dados preservados seguem em `arquivo_descontinuado` até o expurgo.
    }
};
