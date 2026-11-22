<?php

namespace App\Modules\Auth;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Services\SmsMaisService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Core\Support\Phone;
use App\Models\PasswordResetToken;
use App\Models\PhoneVerification;
use App\Models\Session;
use App\Models\SmsMessage;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Confirmação do celular por SMS (SMS+).
 *
 * Com o SMS+ ligado, o celular confirmado passa a ser exigido para usar o aplicativo: o cadastro confirma pelo código
 * do SMS e quem já tem conta (inclusive quem entrou por convite) confirma no próximo acesso, antes de qualquer outra
 * tela (AuthGuard + #[AllowPendingPhone]). Ficam de fora o Portal do Cliente, os administradores da plataforma e as
 * sessões de impersonação. Com o SMS+ desligado nada é bloqueado: o celular segue obrigatório no cadastro e fica para
 * confirmar quando o SMS+ for ligado.
 *
 * O texto do SMS leva o código e nunca é gravado; "SmsMessage" registra só finalidade, final do número e status.
 */
class PhoneVerificationService
{
    public const CODE_TTL_MS = 10 * 60000;

    public const RESEND_MS = 60000;

    public const MAX_ATTEMPTS = 5;

    public function __construct(
        private SmsMaisService $sms,
        private RateLimitService $rate,
        private AuditService $audit,
        private MailService $mail,
    ) {}

    /** Sessão que ainda precisa confirmar o celular: a mesma regra no AuthGuard e no /auth/me. */
    public static function pending(Session $session, SmsMaisService $sms): bool
    {
        $user = $session->user;

        return $session->kind === 'APP' && ! $session->impersonatedBy && $user && $user->platformRole === 'NONE'
            && ! ($user->phone && $user->phoneVerifiedAt) && $sms->enabled();
    }

    public static function codeHash(string $scope, string $code): string
    {
        return Crypto::hmac((string) config('orvya.encryption_key'), "$scope:$code");
    }

    public static function randomCode(): string
    {
        return str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    }

    /** Textos sem acento: fora do alfabeto GSM o SMS cai de 160 para 70 caracteres. */
    public static function message(string $purpose, string $code): string
    {
        return match ($purpose) {
            'SIGNUP' => "Orvya: seu codigo de cadastro e $code. Valido por 15 minutos. Nao compartilhe este codigo.",
            'LOGIN' => "Orvya: seu codigo de acesso e $code. Valido por 10 minutos. Nao compartilhe este codigo.",
            'PASSWORD_RESET' => "Orvya: seu codigo para redefinir a senha e $code. Valido por 15 minutos. Se nao pediu, ignore.",
            default => "Orvya: seu codigo para confirmar o celular e $code. Valido por 10 minutos. Nao compartilhe este codigo.",
        };
    }

    /**
     * Envia um SMS e registra o envio, sem o texto. `SmsMessage.id` é o identificador externo do SMS+ (webhook).
     *
     * @return array{ok: bool, code?: string, error?: string}
     */
    public function deliver(string $phone, string $text, string $purpose, ?string $userId): array
    {
        $message = SmsMessage::admin()->create(['purpose' => $purpose, 'userId' => $userId, 'phoneLast4' => Phone::last4($phone), 'status' => 'sending']);
        $result = $this->sms->send($phone, $text, $message->id);
        try {
            SmsMessage::admin()->where('id', $message->id)->update($result['ok']
                ? ['status' => mb_substr((string) ($result['status'] ?? 'queued'), 0, 40), 'providerId' => $result['providerId'] ?? null]
                : ['status' => 'failed', 'error' => $result['code'] ?? 'SMS_FAILED']);
        } catch (Throwable $e) {
            Log::warning('Registro do SMS não atualizado.', ['id' => $message->id, 'error' => $e->getMessage()]);
        }
        if (! $result['ok']) {
            // Sem saldo, token recusado ou fora do ar: o titular vê um erro genérico; o motivo fica no log e no painel.
            Log::warning('O SMS+ não enviou o SMS.', ['purpose' => $purpose, 'code' => $result['code'] ?? null]);
        }

        return $result;
    }

    /** Falha do envio para quem pediu o código (cadastro e confirmação do celular). */
    public static function deliveryError(array $result): AppError
    {
        return match ($result['code'] ?? null) {
            'SMS_INVALID_NUMBER' => Errors::field('phone', 'Não foi possível enviar SMS para este celular. Confira o número.'),
            'SMS_OPT_OUT' => Errors::field('phone', 'Este celular bloqueou o recebimento de SMS. Informe outro número.'),
            'SMS_NOT_CONFIGURED' => Errors::rule('SMS_DISABLED', 'A confirmação por SMS não está disponível no momento.'),
            default => new AppError(502, 'SMS_UNAVAILABLE', 'Não foi possível enviar o SMS agora. Tente novamente em instantes.'),
        };
    }

    /**
     * Envia o código para confirmar (ou trocar) o celular de quem está logado. Trocar um celular já confirmado, que
     * também recupera a senha, pede a senha atual de quem tem senha.
     *
     * @return array{phone: string, expiresAt: Carbon, resendAt: Carbon}
     */
    public function start(string $phone, ?string $password): array
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de alterar o celular.');
        }
        if (! $this->sms->enabled()) {
            throw Errors::rule('SMS_DISABLED', 'A confirmação por SMS não está disponível no momento.');
        }
        $user = User::admin()->findOrFail($c->userId);
        $verified = $user->phone && $user->phoneVerifiedAt;
        if ($verified && $user->phone === $phone) {
            throw Errors::field('phone', 'Este celular já está confirmado na sua conta.');
        }
        if ($verified && AuthService::hasOwnPassword($user)) {
            // Mesma chave de AuthService::limitPasswordCheck: a senha não vira oráculo por esta rota.
            $this->rate->hit("pwcheck:user:{$user->id}", 10, 15 * 60);
            if (! Js::truthy($password) || ! AuthService::verifyPassword($user->passwordHash, (string) $password)) {
                throw Errors::field('password', Js::truthy($password) ? 'Senha incorreta.' : 'Informe sua senha atual.');
            }
        }
        $this->assertResendAllowed($user->id);
        $this->rate->hit("phone:send:user:{$user->id}", 5, 3600);
        $this->rate->hit('phone:send:number:'.Crypto::sha256($phone), 5, 3600);
        $id = Cuid::generate();
        $code = self::randomCode();
        $row = Db::adminTx(function () use ($user, $phone, $id, $code) {
            $current = User::admin()->whereKey($user->id)->lockForUpdate()->firstOrFail();
            if (! $current->isActive || $current->passwordHash !== $user->passwordHash || $current->googleSub !== $user->googleSub || $current->phone !== $user->phone || $current->phoneVerifiedAt != $user->phoneVerifiedAt) {
                throw Errors::conflict('CREDENTIAL_CHANGED', 'Os dados de acesso mudaram. Confira sua conta antes de alterar o celular.');
            }
            $this->assertResendAllowed($user->id);
            PhoneVerification::admin()->where('userId', $user->id)->whereNull('consumedAt')->delete();
            $now = Carbon::now();

            return PhoneVerification::admin()->create([
                'id' => $id, 'userId' => $user->id, 'phone' => $phone, 'codeHash' => self::codeHash("phone:$id", $code),
                'expiresAt' => $now->copy()->addMilliseconds(self::CODE_TTL_MS), 'sentAt' => $now,
            ]);
        });
        $result = $this->deliver($phone, self::message('PHONE', $code), 'PHONE_VERIFICATION', $user->id);
        if (! $result['ok']) {
            // Sem SMS, o pedido não conta para o intervalo entre envios.
            PhoneVerification::admin()->where('id', $row->id)->delete();
            throw self::deliveryError($result);
        }

        return ['phone' => $phone, 'expiresAt' => $row->expiresAt, 'resendAt' => $row->sentAt->copy()->addMilliseconds(self::RESEND_MS)];
    }

    private function assertResendAllowed(string $userId): void
    {
        $last = PhoneVerification::admin()->where('userId', $userId)->whereNull('consumedAt')->orderByDesc('sentAt')->first(['sentAt']);
        if ($last && $last->sentAt->getTimestampMs() > Js::now() - self::RESEND_MS) {
            throw new AppError(429, 'PHONE_RESEND_WAIT', 'Aguarde um minuto entre os envios de código.');
        }
    }

    /** @return array{phone: string, phoneVerifiedAt: Carbon} */
    public function confirm(string $code): array
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação antes de alterar o celular.');
        }
        $this->rate->hit("phone:verify:user:{$c->userId}", 20, 600);
        $result = Db::adminTx(function () use ($c, $code) {
            Db::admin()->select('SELECT "id" FROM "User" WHERE "id" = ? FOR UPDATE', [$c->userId]);
            $user = User::admin()->findOrFail($c->userId);
            Db::admin()->select('SELECT "id" FROM "PhoneVerification" WHERE "userId" = ? AND "consumedAt" IS NULL FOR UPDATE', [$user->id]);
            $row = PhoneVerification::admin()->where('userId', $user->id)->whereNull('consumedAt')->orderByDesc('sentAt')->first();
            if (! $row || $row->expiresAt->getTimestampMs() <= Js::now()) {
                return ['error' => 'PHONE_CODE_EXPIRED'];
            }
            if ($row->attempts >= self::MAX_ATTEMPTS) {
                return ['error' => 'PHONE_CODE_LOCKED'];
            }
            if (! Crypto::safeEqual($row->codeHash, self::codeHash("phone:{$row->id}", $code))) {
                // Retorna sem lançar para que a tentativa seja confirmada no banco.
                PhoneVerification::admin()->where('id', $row->id)->update(['attempts' => Database::raw('"attempts" + 1')]);

                return ['error' => 'PHONE_CODE_INVALID'];
            }
            $now = Carbon::now();
            $previous = $user->phone && $user->phoneVerifiedAt ? $user->phone : null;
            User::admin()->where('id', $user->id)->update(['phone' => $row->phone, 'phoneVerifiedAt' => $now]);
            PasswordResetToken::admin()->where('userId', $user->id)->where('channel', 'SMS')->whereNull('usedAt')->update(['usedAt' => $now]);
            PhoneVerification::admin()->where('userId', $user->id)->whereNull('consumedAt')->update(['consumedAt' => $now]);

            return ['user' => $user, 'phone' => $row->phone, 'previous' => $previous, 'at' => $now];
        });
        if (isset($result['error'])) {
            throw self::codeError($result['error']);
        }
        $user = $result['user'];
        $this->audit->log([
            'action' => $result['previous'] ? 'auth.phone.changed' : 'auth.phone.verified', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null,
            'before' => $result['previous'] ? ['phoneLast4' => Phone::last4($result['previous'])] : null,
            'after' => ['phoneLast4' => Phone::last4($result['phone'])],
        ]);
        if ($result['previous'] && $result['previous'] !== $result['phone']) {
            $this->notifyChange($user, $result['phone']);
        }

        return ['phone' => $result['phone'], 'phoneVerifiedAt' => $result['at']];
    }

    public static function codeError(string $error): AppError
    {
        return new AppError(422, $error, match ($error) {
            'PHONE_CODE_INVALID', 'SIGNUP_CODE_INVALID' => 'Código incorreto. Confira os seis dígitos.',
            'PHONE_CODE_LOCKED', 'SIGNUP_CODE_LOCKED' => 'Limite de tentativas atingido. Solicite um novo código.',
            default => 'O código expirou. Solicite um novo código.',
        });
    }

    /** O celular também recupera a senha: a troca é avisada no e-mail da conta. */
    private function notifyChange(User $user, string $phone): void
    {
        try {
            $this->mail->send([
                'to' => $user->email, 'template' => 'phone.changed', 'subject' => 'Celular da conta alterado — Orvya',
                'html' => MailTemplates::mailTemplate('phone.changed', 'Celular alterado', '<p>Olá, '.MailTemplates::escapeHtml($user->name).'.</p><p>O celular da sua conta no Orvya foi alterado para o número terminado em <strong>'.MailTemplates::escapeHtml(Phone::last4($phone)).'</strong>. É nele que você passa a receber os códigos por SMS, inclusive os de recuperação de senha.</p><p>Se não foi você, redefina sua senha pela tela de acesso e avise o administrador do seu escritório.</p>'),
            ]);
        } catch (Throwable $e) {
            Log::warning('Aviso de troca de celular não enviado.', ['userId' => $user->id, 'error' => $e->getMessage()]);
        }
    }
}
