<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DELETE FROM "AppRelease"
            WHERE "version" ~ '^[01]\.' AND "status" IN ('SUCCESS', 'FAILED', 'CANCELED');

            DELETE FROM "GlobalSetting"
            WHERE "key" IN ('app.version', 'system.release.notes') AND "value"->>'version' ~ '^[01]\.';

            ALTER TABLE "AppRelease" DROP COLUMN "changes";
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "AppRelease" ADD COLUMN "changes" JSONB NOT NULL DEFAULT '[]'::jsonb;
        SQL);
    }
};
