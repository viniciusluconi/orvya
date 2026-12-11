<?php

use App\Core\Database\Cuid;
use App\Modules\Captain\LegalBase\LegalBaseParser;
use App\Modules\Documents\CleanDocument;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Base jurídica do assistente (11/12/2026): conhecimento jurídico comum a todos os escritórios, versionado.
 *
 * - "LegalKnowledgeVersion": cada arquivo .md enviado vira uma versão (número, data da base, ativa ou não, o texto
 *   original e os totais). Só uma versão fica ativa (índice único parcial).
 * - "LegalKnowledgeSection": os trechos da versão, um por título "##" ({@see LegalBaseParser}), com a parte, o número
 *   da seção, o título, o texto, as marcas "(verificar)", se é do núcleo e a busca textual (português, sem acento,
 *   título com peso maior).
 *
 * Tabelas de plataforma, sem "tenantId" e sem dado de escritório: o runtime do escritório só lê (rls.sql); o Super
 * Admin grava pelo orvya_admin.
 *
 * Dados do escritório que a base usa e o Orvya não tinha: razão social, cidade das peças e "legalProfile"
 * (signatários, regra de assinatura, preposto padrão e conta para alvará).
 *
 * Documento: `origin` = 'CAPTAIN' na minuta salva do Captain e `allowFields` no modelo em branco pedido expressamente;
 * sem ele, a minuta do Captain e o documento de modelo só são gerados (DOCX/PDF) limpos ({@see CleanDocument}).
 *
 * A versão 1 entra aqui, a partir de resources/captain/base-juridica-v1.md, só se ainda não existir.
 */
return new class extends Migration
{
    public function up(): void
    {
        $db = DB::connection('owner');
        $db->unprepared(<<<'SQL'
            CREATE EXTENSION IF NOT EXISTS unaccent;
            CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$ SELECT public.unaccent('public.unaccent', $1) $$;

            CREATE TABLE IF NOT EXISTS "LegalKnowledgeVersion" (
              "id" TEXT NOT NULL,
              "version" INTEGER NOT NULL,
              "label" TEXT,
              "baseDate" DATE NOT NULL,
              "isActive" BOOLEAN NOT NULL DEFAULT false,
              "fileName" TEXT NOT NULL,
              "sha256" TEXT NOT NULL,
              "source" TEXT NOT NULL,
              "sectionCount" INTEGER NOT NULL DEFAULT 0,
              "verifyCount" INTEGER NOT NULL DEFAULT 0,
              "verifySections" INTEGER NOT NULL DEFAULT 0,
              "tokens" INTEGER NOT NULL DEFAULT 0,
              "coreTokens" INTEGER NOT NULL DEFAULT 0,
              "warnings" JSONB NOT NULL DEFAULT '[]',
              "createdById" TEXT,
              "activatedAt" TIMESTAMPTZ(3),
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "LegalKnowledgeVersion_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "LegalKnowledgeVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "LegalKnowledgeVersion_version_key" ON "LegalKnowledgeVersion" ("version");
            CREATE UNIQUE INDEX IF NOT EXISTS "LegalKnowledgeVersion_active_key" ON "LegalKnowledgeVersion" ("isActive") WHERE "isActive";

            CREATE TABLE IF NOT EXISTS "LegalKnowledgeSection" (
              "id" TEXT NOT NULL,
              "versionId" TEXT NOT NULL,
              "position" INTEGER NOT NULL,
              "partNumber" TEXT NOT NULL,
              "partTitle" TEXT NOT NULL,
              "number" TEXT NOT NULL,
              "title" TEXT NOT NULL,
              "content" TEXT NOT NULL,
              "verifyCount" INTEGER NOT NULL DEFAULT 0,
              "isCore" BOOLEAN NOT NULL DEFAULT false,
              "tokens" INTEGER NOT NULL DEFAULT 0,
              "search" tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('portuguese'::regconfig, f_unaccent("number" || ' ' || "title")), 'A')
                || setweight(to_tsvector('portuguese'::regconfig, f_unaccent("partTitle")), 'C')
                || setweight(to_tsvector('portuguese'::regconfig, f_unaccent("content")), 'B')
              ) STORED,
              CONSTRAINT "LegalKnowledgeSection_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "LegalKnowledgeSection_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "LegalKnowledgeVersion"("id") ON UPDATE CASCADE ON DELETE CASCADE
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "LegalKnowledgeSection_versionId_position_key" ON "LegalKnowledgeSection" ("versionId", "position");
            CREATE INDEX IF NOT EXISTS "LegalKnowledgeSection_search_idx" ON "LegalKnowledgeSection" USING gin ("search");

            ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "legalName" TEXT;
            ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "piecesCity" TEXT;
            ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "legalProfile" JSONB;
            ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "origin" TEXT;
            ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "allowFields" BOOLEAN NOT NULL DEFAULT false;

            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'REVOKE ALL ON "LegalKnowledgeVersion", "LegalKnowledgeSection" FROM orvya_app';
                EXECUTE 'GRANT SELECT ON "LegalKnowledgeVersion", "LegalKnowledgeSection" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "LegalKnowledgeVersion", "LegalKnowledgeSection" TO orvya_admin';
              END IF;
            END $$;
        SQL);

        if ($db->table('LegalKnowledgeVersion')->where('version', 1)->exists()) {
            return;
        }
        $file = base_path('resources/captain/base-juridica-v1.md');
        $source = (string) file_get_contents($file);
        $parsed = LegalBaseParser::parse($source);
        $sections = $parsed['sections'];
        $versionId = Cuid::generate();
        $db->transaction(static function () use ($db, $versionId, $source, $parsed, $sections) {
            $db->table('LegalKnowledgeVersion')->insert([
                'id' => $versionId,
                'version' => 1,
                'label' => $parsed['label'],
                'baseDate' => $parsed['baseDate'] ?? '2026-12-11',
                'isActive' => true,
                'fileName' => 'base-juridica-v1.md',
                'sha256' => hash('sha256', $source),
                'source' => $source,
                'sectionCount' => count($sections),
                'verifyCount' => array_sum(array_column($sections, 'verifyCount')),
                'verifySections' => count(array_filter($sections, static fn (array $s) => $s['verifyCount'] > 0)),
                'tokens' => array_sum(array_column($sections, 'tokens')),
                'coreTokens' => array_sum(array_map(static fn (array $s) => $s['isCore'] ? $s['tokens'] : 0, $sections)),
                'warnings' => json_encode(LegalBaseParser::warnings($sections), JSON_UNESCAPED_UNICODE),
                'activatedAt' => now(),
            ]);
            foreach (array_chunk($sections, 50) as $chunk) {
                $db->table('LegalKnowledgeSection')->insert(array_map(static fn (array $s) => [
                    'id' => Cuid::generate(),
                    'versionId' => $versionId,
                    'position' => $s['position'],
                    'partNumber' => $s['partNumber'],
                    'partTitle' => $s['partTitle'],
                    'number' => $s['number'],
                    'title' => $s['title'],
                    'content' => $s['content'],
                    'verifyCount' => $s['verifyCount'],
                    'isCore' => $s['isCore'],
                    'tokens' => $s['tokens'],
                ], $chunk));
            }
        });
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "LegalKnowledgeSection";
            DROP TABLE IF EXISTS "LegalKnowledgeVersion";
            ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "legalName", DROP COLUMN IF EXISTS "piecesCity", DROP COLUMN IF EXISTS "legalProfile";
            ALTER TABLE "Document" DROP COLUMN IF EXISTS "origin", DROP COLUMN IF EXISTS "allowFields";
        SQL);
    }
};
