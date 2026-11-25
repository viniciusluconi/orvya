<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Retira os quadros de atividades do app, sem cópia dos dados.
 *
 * - Apaga as tabelas dos quadros e das colunas e, em "Activity", as colunas do quadro, da coluna e da posição (com as
 *   chaves estrangeiras e os índices delas). As atividades continuam como estão.
 * - Apaga a chave do recurso em "FeatureFlag" e nos recursos dos planos, a novidade do mural, os avisos que levavam à
 *   tela, as linhas do histórico das atividades que só falavam do quadro e os registros de auditoria dos quadros.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "Activity"
              DROP COLUMN IF EXISTS "kanbanBoardId",
              DROP COLUMN IF EXISTS "kanbanColumnId",
              DROP COLUMN IF EXISTS "kanbanPosition";
            DROP TABLE IF EXISTS "KanbanColumn" CASCADE;
            DROP TABLE IF EXISTS "KanbanBoard" CASCADE;

            DELETE FROM "FeatureFlag" WHERE "key" = 'kanban';
            UPDATE "Plan" SET features = features - 'kanban' WHERE jsonb_typeof(features) = 'object' AND features ? 'kanban';
            DELETE FROM "PlatformNews" WHERE "id" = 'orvya-novidade-crm';
            UPDATE "Alert" SET link = NULL WHERE link LIKE '/app/crm%' OR link LIKE '/app/kanban%';

            DELETE FROM "Comment" WHERE kind = 'AUTOMATIC' AND "activityId" IS NOT NULL
              AND (text LIKE '% moveu o cartão para a coluna %' OR text ~ '^[^;]* alterou a coluna do kanban\.$');
            UPDATE "Comment" SET text = replace(replace(text, '; alterou a coluna do kanban', ''), 'alterou a coluna do kanban; ', '')
              WHERE kind = 'AUTOMATIC' AND "activityId" IS NOT NULL AND text LIKE '%alterou a coluna do kanban%';

            DELETE FROM "AuditLog" WHERE entity = 'KanbanBoard' OR action LIKE 'kanban.%';
        SQL);
    }

    public function down(): void
    {
        // Os quadros e os dados apagados não voltam.
    }
};
