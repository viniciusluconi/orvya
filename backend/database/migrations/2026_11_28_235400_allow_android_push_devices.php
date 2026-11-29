<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->statement(<<<'SQL'
            ALTER TABLE "PushDevice" DROP CONSTRAINT "PushDevice_platform_check",
                ADD CONSTRAINT "PushDevice_platform_check" CHECK ("platform" IN ('IOS', 'ANDROID'))
            SQL);
    }

    public function down(): void
    {
        // Um rollback com registros Android ativos exige revogação explícita, preservando os tokens.
        DB::connection('owner')->statement(<<<'SQL'
            ALTER TABLE "PushDevice" DROP CONSTRAINT "PushDevice_platform_check",
                ADD CONSTRAINT "PushDevice_platform_check" CHECK ("platform" = 'IOS')
            SQL);
    }
};
