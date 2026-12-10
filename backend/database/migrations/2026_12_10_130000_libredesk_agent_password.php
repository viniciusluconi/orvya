<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * "LibredeskAgent" ganha `passwordFingerprint`: o SHA-256 do hash de senha que o Orvya mandou por último ao Libredesk.
 * A sincronização compara com o hash atual do usuário e só manda de novo quando a senha muda no Orvya. Guarda só a
 * impressão digital, nunca o hash.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "LibredeskAgent" ADD COLUMN IF NOT EXISTS "passwordFingerprint" TEXT;');
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "LibredeskAgent" DROP COLUMN IF EXISTS "passwordFingerprint";');
    }
};
