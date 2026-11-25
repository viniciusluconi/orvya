<?php

namespace App\Modules\Support\Assistant;

use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Support\Crypto;
use App\Core\Support\Phone;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportVerification;
use App\Models\User;
use App\Modules\Support\Site\SiteChatChannel;
use App\Modules\Support\SupportEvents;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Throwable;

/**
 * Confirmação da identidade de quem escreve no Atendimento: um código de 6 dígitos enviado ao e-mail da conta, que a
 * pessoa digita na conversa. O celular da conversa nunca confirma identidade.
 *
 * Regras:
 * - HMAC com escopo (conversa e usuário) e a chave de cifragem da instalação; vale TTL_MINUTES;
 * - no máximo MAX_ATTEMPTS conferências por código, cada uma reservada por `UPDATE … WHERE "attempts" < 5` antes de
 *   conferir; uso único (`"consumedAt" IS NULL` na baixa);
 * - reenvio só depois de RESEND_SECONDS e até MAX_PER_HOUR códigos por hora por pessoa;
 * - um código novo só invalida o anterior depois que o e-mail foi aceito pela caixa de saída.
 *
 * Respostas sempre neutras: nunca revelam se o e-mail tem conta. Quem tem papel na plataforma (Super Admin ou Suporte)
 * nunca é atendido por aqui. A identidade vale READ_HOURS para ler dados e ACTION_HOURS para ações.
 */
final class SupportVerificationService
{
    public const TTL_MINUTES = 10;

    public const MAX_ATTEMPTS = 5;

    public const RESEND_SECONDS = 60;

    public const MAX_PER_HOUR = 5;

    public const READ_HOURS = 24;

    public const ACTION_HOURS = 1;

    public function __construct(private MailService $mail, private SupportEvents $events) {}

    /** Usuário que pode ser atendido pelo chat: ativo e sem papel na plataforma. */
    public static function eligible(string $email): ?User
    {
        $email = mb_strtolower(trim($email), 'UTF-8');
        if (! filter_var($email, FILTER_VALIDATE_EMAIL)) {
            return null;
        }

        return User::admin()->where('email', $email)->where('isActive', true)->where('platformRole', 'NONE')->first();
    }

    public static function maskEmail(string $email): string
    {
        [$name, $domain] = array_pad(explode('@', mb_strtolower($email, 'UTF-8'), 2), 2, '');

        return mb_substr($name, 0, 1).str_repeat('•', max(2, min(6, mb_strlen($name) - 1))).'@'.$domain;
    }

    private static function scope(SupportConversation $c, string $userId): string
    {
        return "support:{$c->id}:{$userId}";
    }

    private static function codeHash(string $scope, string $code): string
    {
        return Crypto::hmac((string) config('orvya.encryption_key'), "$scope:$code");
    }

    private static function randomCode(): string
    {
        return str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
    }

    /**
     * Envia o código ao e-mail da conta, se houver conta elegível. Nada na volta diz se a conta existe.
     *
     * @return array{resultado: string, como_funciona: string}
     */
    public function send(SupportConversation $c, string $email): array
    {
        $neutral = [
            'resultado' => 'pedido feito',
            'como_funciona' => 'Se o e-mail estiver cadastrado, chega em instantes um código de 6 dígitos (vale '.self::TTL_MINUTES.' minutos) que a pessoa digita aqui na conversa. Vale sempre o último código que chegou; outro só depois de um minuto. Pode cair no spam. A resposta é a mesma exista a conta ou não.',
        ];
        $email = mb_strtolower(trim($email), 'UTF-8');
        if (! filter_var($email, FILTER_VALIDATE_EMAIL)) {
            throw new RuntimeException('E-mail inválido. Peça o e-mail de acesso completo.');
        }
        $user = self::eligible($email);
        if (! $user) {
            return $neutral;
        }
        $recent = SupportVerification::admin()->where('userId', $user->id)->whereNotNull('sentAt');
        if ((clone $recent)->where('conversationId', $c->id)->where('sentAt', '>', Carbon::now()->subSeconds(self::RESEND_SECONDS))->exists()
            || (clone $recent)->where('sentAt', '>', Carbon::now()->subHour())->count() >= self::MAX_PER_HOUR) {
            return $neutral;
        }
        $code = self::randomCode();
        $row = SupportVerification::admin()->create([
            'conversationId' => $c->id,
            'userId' => $user->id,
            'codeHash' => self::codeHash(self::scope($c, $user->id), $code),
            'expiresAt' => Carbon::now()->addMinutes(self::TTL_MINUTES),
        ]);
        try {
            $phone = Phone::maskE164((string) (SupportContact::admin()->where('id', $c->contactId)->value('phone') ?? ''));
            // O canal da conversa: o WhatsApp (com o celular mascarado) ou o chat do site.
            $via = $c->channel === SiteChatChannel::KEY ? SiteChatChannel::via($c) : 'pelo WhatsApp'.($phone !== '' ? ' (celular '.MailTemplates::escapeHtml($phone).')' : '');
            $this->mail->send([
                'to' => $user->email,
                'subject' => 'Código para o atendimento do Orvya',
                'template' => 'support.identity-code',
                'html' => MailTemplates::mailTemplate('support.identity-code', 'Confirme que é você',
                    '<p>Para confirmar a sua identidade no atendimento do Orvya '.$via.', informe este código na conversa:</p>'
                    .MailTemplates::mailCode($code)
                    .'<p>O código vale <strong>'.self::TTL_MINUTES.' minutos</strong> e só pode ser usado uma vez. A equipe do Orvya nunca pede a sua senha.</p>'
                    .'<p>Se não foi você que pediu, ignore esta mensagem: sem o código, ninguém vê os dados da sua conta.</p>'),
            ]);
        } catch (Throwable $e) {
            // O e-mail não entrou na caixa de saída: o código anterior continua valendo.
            $row->delete();
            Log::warning('Atendimento: código de identidade não enviado', ['conversation' => $c->id, 'error' => $e->getMessage()]);

            return $neutral;
        }
        $row->update(['sentAt' => Carbon::now()]);
        SupportVerification::admin()->where('conversationId', $c->id)->where('userId', $user->id)->where('id', '!=', $row->id)->whereNull('consumedAt')->update(['consumedAt' => Carbon::now()]);
        $this->events->log($c, 'support.identityCode', ['detalhe' => self::maskEmail($user->email)]);

        return $neutral;
    }

    /**
     * Confere o código digitado. Certo: a identidade fica confirmada nesta conversa e volta o usuário.
     *
     * @throws RuntimeException com o motivo para a IA explicar (sem revelar se o e-mail tem conta)
     */
    public function confirm(SupportConversation $c, string $email, string $code): User
    {
        $code = (string) preg_replace('/\D+/', '', $code);
        $wrong = 'Código incorreto ou expirado. Confira o e-mail informado e o código, ou peça um novo.';
        $user = self::eligible($email);
        if (strlen($code) !== 6 || ! $user) {
            throw new RuntimeException($wrong);
        }
        $row = SupportVerification::admin()->where('conversationId', $c->id)->where('userId', $user->id)
            ->whereNotNull('sentAt')->whereNull('consumedAt')->where('expiresAt', '>', Carbon::now())
            ->orderByDesc('createdAt')->first();
        if (! $row) {
            throw new RuntimeException($wrong);
        }
        // Reserva a conferência antes de comparar: tentativas em paralelo não passam do limite.
        $reserved = SupportVerification::admin()->where('id', $row->id)->whereNull('consumedAt')->where('attempts', '<', self::MAX_ATTEMPTS)->increment('attempts');
        if (! $reserved) {
            throw new RuntimeException('Muitas tentativas com este código. Peça um novo código.');
        }
        if (! hash_equals($row->codeHash, self::codeHash(self::scope($c, $user->id), $code))) {
            $left = self::MAX_ATTEMPTS - (int) SupportVerification::admin()->where('id', $row->id)->value('attempts');

            throw new RuntimeException($left > 0 ? "Código incorreto. Restam {$left} tentativa(s) com este código." : 'Código incorreto. Este código não vale mais: peça um novo.');
        }
        if (! SupportVerification::admin()->where('id', $row->id)->whereNull('consumedAt')->update(['consumedAt' => Carbon::now()])) {
            throw new RuntimeException($wrong);
        }
        $c->update(['verifiedUserId' => $user->id, 'verifiedAt' => Carbon::now(), 'assistantState' => null]);
        SupportContact::admin()->where('id', $c->contactId)->update(['userId' => $user->id, 'userLink' => 'VERIFIED']);
        $this->events->log($c, 'support.verified', ['detalhe' => $user->name.' ('.self::maskEmail($user->email).')']);

        return $user;
    }

    /** Usuário com a identidade confirmada nesta conversa há menos de $hours horas (ativo e sem papel na plataforma). */
    public static function verifiedUser(SupportConversation $c, int $hours = self::READ_HOURS): ?User
    {
        if (! $c->verifiedUserId || ! $c->verifiedAt || $c->verifiedAt->lt(Carbon::now()->subHours($hours))) {
            return null;
        }

        return User::admin()->where('id', $c->verifiedUserId)->where('isActive', true)->where('platformRole', 'NONE')->first();
    }
}
