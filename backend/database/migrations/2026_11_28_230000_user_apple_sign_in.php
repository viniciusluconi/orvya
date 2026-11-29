<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Iniciar sessão com a Apple (app do iPhone): vínculo pelo `sub` do identity token, como o do Google. O refresh token da
 * Apple fica cifrado para revogar o acesso quando a pessoa desconecta a Apple ou exclui a conta (exigência da App Store).
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appleSub" TEXT;
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appleEmail" TEXT;
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appleLinkedAt" TIMESTAMP(3);
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appleRefreshTokenEnc" TEXT;
            CREATE UNIQUE INDEX IF NOT EXISTS "User_appleSub_key" ON "User"("appleSub");
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DROP INDEX IF EXISTS "User_appleSub_key";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "appleRefreshTokenEnc";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "appleLinkedAt";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "appleEmail";
            ALTER TABLE "User" DROP COLUMN IF EXISTS "appleSub";
        SQL);
    }
};
