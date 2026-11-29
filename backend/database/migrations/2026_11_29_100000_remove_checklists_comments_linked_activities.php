<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Retira do app os checklists, os comentários e as atividades vinculadas, sem cópia dos dados (29/11/2026).
 *
 * - Apaga a tabela "Checklist" e, em "Activity", a coluna "parentActivityId" (com a chave estrangeira e os índices
 *   dela): as atividades que eram vinculadas a outra continuam, agora independentes.
 * - Apaga os comentários escritos pelas pessoas ("Comment" com kind MANUAL). O histórico automático das atividades
 *   (kind AUTOMATIC) fica, menos as linhas que só falavam de checklists.
 * - Apaga os avisos de comentário e de menção e a preferência `comments` dos avisos de cada pessoa.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP TABLE IF EXISTS "Checklist" CASCADE;
            ALTER TABLE "Activity" DROP COLUMN IF EXISTS "parentActivityId";

            DELETE FROM "Comment" WHERE kind = 'MANUAL';
            DELETE FROM "Comment" WHERE kind = 'AUTOMATIC' AND "activityId" IS NOT NULL
              AND (text LIKE '% adicionou o checklist "%' OR text LIKE '% removeu o checklist "%');

            DELETE FROM "Alert" WHERE title LIKE '% mencionou você em um comentário' OR title LIKE 'Novo comentário em "%';

            UPDATE "UserPreference"
              SET "notificationPrefs" = jsonb_set(
                jsonb_set("notificationPrefs"::jsonb, '{email}', COALESCE("notificationPrefs"::jsonb -> 'email', '{}'::jsonb) - 'comments'),
                '{inApp}', COALESCE("notificationPrefs"::jsonb -> 'inApp', '{}'::jsonb) - 'comments')
              WHERE jsonb_typeof("notificationPrefs"::jsonb) = 'object'
                AND (("notificationPrefs"::jsonb -> 'email') ? 'comments' OR ("notificationPrefs"::jsonb -> 'inApp') ? 'comments');
        SQL);
    }

    public function down(): void
    {
        // Os checklists, os comentários e os vínculos apagados não voltam.
    }
};
