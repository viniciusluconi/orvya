<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Reações nas mensagens do atendimento (05/12/2026): um emoji por lado, `{"visitor": "👍", "team": "❤️"}`. O visitante
 * reage no chat do site; a equipe, na conversa do Super Admin.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "SupportMessage" ADD COLUMN IF NOT EXISTS "reactions" JSONB;');
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "SupportMessage" DROP COLUMN IF EXISTS "reactions";');
    }
};
