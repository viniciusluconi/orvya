<?php

namespace App\Modules\Activities;

use App\Core\Support\Js;
use Illuminate\Support\Facades\DB;

/** Títulos já definidos em workflows, publicações e seeds também entram no catálogo do escritório (task-title.ts). */
final class TaskTitle
{
    /** @return array{titleItemId: string, title: string} */
    public static function registerTaskTitle(string $tenantId, string $title, string $connection = 'pgsql'): array
    {
        $name = Js::trim($title);
        if ($name === '') {
            $name = 'Tarefa sem título';
        }
        $item = DB::connection($connection)->selectOne(<<<'SQL'
            WITH scope AS MATERIALIZED (SELECT set_config('app.tenant_id', ?::text, true))
            INSERT INTO "ActivityTitleItem" ("id", "tenantId", "type", "name")
            SELECT 'task_title_' || md5(?::text || ':' || LOWER(?::text)), ?::text, 'TASK', ?::text FROM scope
            ON CONFLICT ("tenantId", "type", LOWER(BTRIM("name")))
            DO UPDATE SET "name" = "ActivityTitleItem"."name"
            RETURNING "id", "name"
            SQL, [$tenantId, $tenantId, $name, $tenantId, $name]);

        return ['titleItemId' => $item->id, 'title' => $item->name];
    }
}
