<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * O cadastro pela Apple tem canal próprio na origem do escritório: antes, contava como cadastro por e-mail. A versão
 * anterior só grava EMAIL e GOOGLE, que continuam aceitos.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "TenantAttribution" DROP CONSTRAINT IF EXISTS "TenantAttribution_channel_check";
            ALTER TABLE "TenantAttribution" ADD CONSTRAINT "TenantAttribution_channel_check" CHECK ("channel" IN ('EMAIL', 'GOOGLE', 'APPLE'));
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            UPDATE "TenantAttribution" SET "channel" = 'EMAIL' WHERE "channel" = 'APPLE';
            ALTER TABLE "TenantAttribution" DROP CONSTRAINT IF EXISTS "TenantAttribution_channel_check";
            ALTER TABLE "TenantAttribution" ADD CONSTRAINT "TenantAttribution_channel_check" CHECK ("channel" IN ('EMAIL', 'GOOGLE'));
        SQL);
    }
};
