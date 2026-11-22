<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE TABLE "PlatformNews" (
              "id" TEXT PRIMARY KEY,
              "title" TEXT NOT NULL,
              "category" TEXT NOT NULL CHECK ("category" IN ('NEWS', 'GUIDE', 'ANNOUNCEMENT')),
              "body" TEXT NOT NULL,
              "publishedAt" TIMESTAMP(3),
              "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
              "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX "PlatformNews_publishedAt_id_idx" ON "PlatformNews" ("publishedAt", "id");
            REVOKE ALL ON "PlatformNews" FROM PUBLIC;
            DO $$ BEGIN
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_app') THEN
                REVOKE ALL ON "PlatformNews" FROM orvya_app;
              END IF;
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'orvya_admin') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON "PlatformNews" TO orvya_admin;
              END IF;
            END $$;

            INSERT INTO "PlatformNews" ("id", "title", "category", "body", "publishedAt") VALUES
              ('orvya-agenda', 'Agenda reúne prazos, audiências e tarefas', 'NEWS',
               'Na Agenda do Orvya, a equipe pode consultar os compromissos do escritório em uma só tela. Use os filtros por tipo de atividade para localizar uma audiência ou conferir os próximos prazos.', CURRENT_TIMESTAMP),
              ('orvya-acesso', 'Como recuperar o acesso à sua conta', 'GUIDE',
               'Na tela de login, selecione “Esqueceu sua senha?” e informe o e-mail da conta. Você receberá um código para escolher uma nova senha. Se a mensagem demorar, confira a caixa de spam.', CURRENT_TIMESTAMP);
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->statement('DROP TABLE IF EXISTS "PlatformNews"');
    }
};
