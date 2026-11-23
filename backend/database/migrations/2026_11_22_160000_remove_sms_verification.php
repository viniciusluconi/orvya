<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remoção do SMS (11/2026): o acesso por código, a confirmação do celular, a recuperação de senha por SMS e a
 * integração SMS+ saíram do app. O celular segue obrigatório no cadastro, sem confirmação, e o código do cadastro
 * vai só por e-mail.
 *
 * Os tokens cifrados do SMS+ ("GlobalSetting" `sms.smsmais*`) não servem para mais nada e são apagados. As tabelas
 * "PhoneVerification", "SmsMessage" e "LoginChallenge" e as colunas "User"."phoneVerifiedAt", "PendingSignup"."channel"
 * e "PasswordResetToken"."channel" ficam como estão: o histórico continua no banco. Os avisos pelo WhatsApp do Orvya e
 * o atendimento passam a usar o celular da conta, confirmado ou não.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DELETE FROM "GlobalSetting" WHERE key = 'sms.smsmais' OR key LIKE 'sms.smsmais.%';
        SQL);
    }

    public function down(): void
    {
        // Os tokens apagados não voltam: a integração foi removida.
    }
};
