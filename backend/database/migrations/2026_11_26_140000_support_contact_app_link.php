<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Vínculo `APP` no contato do suporte: o chat dentro do app grava a pessoa logada com `userLink = 'APP'`
 * (SiteChatService::appStart), e a regra do banco só aceitava PHONE_MATCH e VERIFIED. A primeira mensagem pelo chat no
 * app respondia 500 e a conversa não chegava ao Atendimento. Na volta, os contatos do app perdem o vínculo antes de a regra voltar.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_userLink_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_userLink_check"
              CHECK ("userLink" IS NULL OR "userLink" IN ('PHONE_MATCH', 'VERIFIED', 'APP'));
        SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            UPDATE "SupportContact" SET "userLink" = NULL WHERE "userLink" = 'APP';
            ALTER TABLE "SupportContact" DROP CONSTRAINT IF EXISTS "SupportContact_userLink_check";
            ALTER TABLE "SupportContact" ADD CONSTRAINT "SupportContact_userLink_check"
              CHECK ("userLink" IS NULL OR "userLink" IN ('PHONE_MATCH', 'VERIFIED'));
        SQL);
    }
};
