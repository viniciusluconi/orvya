<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Aparelhos das notificações push (APNs) do app do iPhone. Tabela global, como `Session`: o papel de runtime do
 * escritório não tem acesso (database/sql/rls.sql). O aparelho sai junto com a sessão que o registrou: na exclusão,
 * pela chave estrangeira; na revogação (logout, troca de senha, revogação pelo painel ou pelo escritório), pelo gatilho,
 * que cobre todos os caminhos que gravam `revokedAt`.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE "PushDevice" (
              "id" TEXT PRIMARY KEY,
              "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              "sessionId" TEXT REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE,
              "token" TEXT NOT NULL,
              "environment" TEXT NOT NULL CHECK ("environment" IN ('sandbox', 'production')),
              "platform" TEXT NOT NULL DEFAULT 'IOS' CHECK ("platform" IN ('IOS')),
              "appVersion" TEXT,
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE UNIQUE INDEX "PushDevice_token_key" ON "PushDevice" ("token");
            CREATE INDEX "PushDevice_userId_idx" ON "PushDevice" ("userId");
            CREATE INDEX "PushDevice_sessionId_idx" ON "PushDevice" ("sessionId");

            CREATE OR REPLACE FUNCTION push_device_session_revoked() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
              DELETE FROM "PushDevice" WHERE "sessionId" = NEW."id";
              RETURN NEW;
            END $$;
            CREATE TRIGGER "Session_revoked_push_devices" AFTER UPDATE OF "revokedAt" ON "Session"
              FOR EACH ROW WHEN (OLD."revokedAt" IS NULL AND NEW."revokedAt" IS NOT NULL)
              EXECUTE FUNCTION push_device_session_revoked();

            REVOKE ALL ON "PushDevice" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                REVOKE ALL ON "PushDevice" FROM orvya_app;
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON "PushDevice" TO orvya_admin;
              END IF;
            END $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TRIGGER IF EXISTS "Session_revoked_push_devices" ON "Session";
            DROP FUNCTION IF EXISTS push_device_session_revoked();
            DROP TABLE IF EXISTS "PushDevice";
        SQL);
    }
};
