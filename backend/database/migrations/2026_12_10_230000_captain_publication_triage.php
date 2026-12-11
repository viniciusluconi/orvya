<?php

use App\Modules\Captain\Office\OfficeTriage;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Triagem do Captain por publicação (10/12/2026): o resumo, a urgência, a providência e o prazo sugerido ficam
 * guardados, feitos sozinhos quando a publicação chega ({@see OfficeTriage}) ou pelo botão
 * na página da publicação. Uma linha por publicação; a análise nova substitui a anterior.
 *
 * `status`: OK (com `result`), FAILED (com `error`) ou SKIPPED (segredo de justiça ou sem texto). RLS por escritório,
 * também em rls.sql.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "CaptainPublicationTriage" (
              "id" TEXT NOT NULL,
              "tenantId" TEXT NOT NULL,
              "publicationId" TEXT NOT NULL,
              "status" TEXT NOT NULL,
              "automatic" BOOLEAN NOT NULL DEFAULT false,
              "urgency" TEXT,
              "result" JSONB,
              "notes" JSONB NOT NULL DEFAULT '[]',
              "model" TEXT,
              "error" TEXT,
              "createdById" TEXT,
              "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              CONSTRAINT "CaptainPublicationTriage_pkey" PRIMARY KEY ("id"),
              CONSTRAINT "CaptainPublicationTriage_status_check" CHECK ("status" IN ('OK', 'FAILED', 'SKIPPED')),
              CONSTRAINT "CaptainPublicationTriage_urgency_check" CHECK ("urgency" IS NULL OR "urgency" IN ('ALTA', 'MEDIA', 'BAIXA')),
              CONSTRAINT "CaptainPublicationTriage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainPublicationTriage_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "Publication"("id") ON UPDATE CASCADE ON DELETE CASCADE,
              CONSTRAINT "CaptainPublicationTriage_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE SET NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS "CaptainPublicationTriage_publicationId_key" ON "CaptainPublicationTriage" ("publicationId");
            CREATE INDEX IF NOT EXISTS "CaptainPublicationTriage_tenantId_urgency_idx" ON "CaptainPublicationTriage" ("tenantId", "urgency");

            ALTER TABLE "CaptainPublicationTriage" ENABLE ROW LEVEL SECURITY;
            ALTER TABLE "CaptainPublicationTriage" FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS tenant_isolation ON "CaptainPublicationTriage";
            CREATE POLICY tenant_isolation ON "CaptainPublicationTriage" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "CaptainPublicationTriage" TO orvya_app';
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON "CaptainPublicationTriage" TO orvya_admin';
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('DROP TABLE IF EXISTS "CaptainPublicationTriage";');
    }
};
