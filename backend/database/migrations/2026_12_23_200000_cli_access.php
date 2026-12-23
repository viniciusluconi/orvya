<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Super Admin › CLI (docs/modulos/cli.md): "User" ganha `cliAccess`, a opção "Acesso à CLI" da Equipe Superadmin. Nasce desligada
 * para todos, inclusive para quem tem acesso total, e é ligada por pessoa.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cliAccess" BOOLEAN NOT NULL DEFAULT false;');
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "User" DROP COLUMN IF EXISTS "cliAccess";');
    }
};
