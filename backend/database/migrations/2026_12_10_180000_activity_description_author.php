<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Quem escreveu e quando nas observações e no motivo do cancelamento, como já aparece no resultado: "(Nome às
 * dd/mm/aaaa hh:mm)".
 *
 * - "Activity" ganha `descriptionUpdatedAt` e `descriptionUpdatedById`, gravados quando as observações mudam.
 * - O cancelamento passa a gravar `completedAt` e `completedById`, como a conclusão.
 *
 * As atividades que já existem são preenchidas pelo Histórico de alterações (comentários automáticos): a última
 * alteração das observações (ou, sem ela, quem criou a atividade) e o último cancelamento.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "descriptionUpdatedAt" TIMESTAMP(3);
            ALTER TABLE "Activity" ADD COLUMN IF NOT EXISTS "descriptionUpdatedById" TEXT;

            UPDATE "Activity" a
               SET "descriptionUpdatedAt" = coalesce(c."createdAt", a."createdAt"),
                   "descriptionUpdatedById" = coalesce(c."authorId", a."createdById")
              FROM "Activity" base
              LEFT JOIN LATERAL (
                SELECT "createdAt", "authorId" FROM "Comment"
                 WHERE "activityId" = base."id" AND "kind" = 'AUTOMATIC' AND "text" LIKE '%alterou as observações%'
                 ORDER BY "createdAt" DESC LIMIT 1
              ) c ON true
             WHERE base."id" = a."id"
               AND a."descriptionUpdatedAt" IS NULL
               AND nullif(btrim(a."description"), '') IS NOT NULL;

            UPDATE "Activity" a
               SET "completedAt" = c."createdAt", "completedById" = c."authorId"
              FROM (
                SELECT DISTINCT ON ("activityId") "activityId", "createdAt", "authorId" FROM "Comment"
                 WHERE "kind" = 'AUTOMATIC' AND "text" LIKE '% cancelou a atividade.%'
                 ORDER BY "activityId", "createdAt" DESC
              ) c
             WHERE c."activityId" = a."id" AND a."status" = 'CANCELED' AND a."completedAt" IS NULL;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "Activity" DROP COLUMN IF EXISTS "descriptionUpdatedAt";
            ALTER TABLE "Activity" DROP COLUMN IF EXISTS "descriptionUpdatedById";
        SQL);
    }
};
