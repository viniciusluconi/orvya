<?php

namespace App\Modules\SupportMcp;

use App\Core\Errors\AppError;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/**
 * Quem conversa com o atendimento do atende.orvya.net (Libredesk). A identidade vem só dos cabeçalhos que o servidor do
 * Libredesk acrescenta a cada chamada de ferramenta, que o modelo não vê nem altera: o login assinado pelo Orvya no widget
 * (id externo do contato) ou o código que o Orvya mandou ao e-mail cadastrado, confirmado e guardado só para aquele contato
 * naquela conversa. O e-mail do contato no Libredesk nunca basta: no WhatsApp, ele é só o que alguém digitou.
 *
 * O Orvya não tem verificação em duas etapas no login. Se passar a ter, o código por e-mail não pode valer mais que o segundo
 * fator: quem a usa só pode ser atendido com o chat aberto dentro do app.
 */
final class AtendeIdentity
{
    public const CODE_SECONDS = 600;

    /** Tentativas por código; errou todas, a pessoa pede outro. */
    public const CODE_ATTEMPTS = 3;

    private const CODES_PER_CONTACT_PER_HOUR = 5;

    private const CODES_PER_EMAIL_PER_HOUR = 3;

    private const CODES_PER_EMAIL_PER_DAY = 6;

    /** Validade da confirmação por código, dentro da conversa em que ela foi feita. */
    public const LINK_SECONDS = 12 * 3600;

    private const CONTACT_TYPES = ['visitor', 'contact'];

    private function __construct(
        public readonly int $contactId,
        public readonly string $contactType,
        private readonly string $externalId,
        public readonly string $conversation,
    ) {}

    public static function fromRequest(Request $request): ?self
    {
        $id = trim((string) $request->header('X-Libredesk-Contact-Id'));
        $type = trim((string) $request->header('X-Libredesk-Contact-Type'));
        $conversation = strtolower(trim((string) $request->header('X-Libredesk-Conversation-UUID')));
        if (! preg_match('/^[1-9][0-9]{0,17}$/D', $id) || ! in_array($type, self::CONTACT_TYPES, true) || ! preg_match('/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/D', $conversation)) {
            return null;
        }

        return new self((int) $id, $type, trim((string) $request->header('X-Libredesk-Contact-External-Id')), $conversation);
    }

    /**
     * O `external_user_id` que o Orvya põe no JWT do widget para quem está logado no app: o id do usuário e uma assinatura
     * que só o Orvya gera. Um id externo sem ela (criado por um atendente no Libredesk, por exemplo) não identifica ninguém.
     */
    public static function externalIdFor(string $userId): string
    {
        return $userId.'.'.self::signature($userId);
    }

    /** O usuário do Orvya confirmado nesta conversa, ou null. */
    public function userId(): ?string
    {
        if ($this->contactType === 'contact' && substr_count($this->externalId, '.') === 1) {
            [$userId, $signature] = explode('.', $this->externalId);
            if ($userId !== '' && hash_equals(self::signature($userId), $signature)) {
                return $userId;
            }
        }
        $link = Cache::get($this->key('link'));

        return is_array($link) && is_string($link['userId'] ?? null) ? $link['userId'] : null;
    }

    /**
     * Manda um código ao e-mail, se ele for de uma conta atendida aqui. A resposta é a mesma em qualquer caso, para não
     * revelar quem tem conta; com um e-mail sem conta, o código pendente nunca confere.
     *
     * @return array<string, mixed>
     */
    public function sendCode(string $email): array
    {
        $email = mb_strtolower(trim($email), 'UTF-8');
        if (mb_strlen($email) > 254 || ! filter_var($email, FILTER_VALIDATE_EMAIL)) {
            throw new SupportToolDenied('Informe o e-mail completo que a pessoa usa para entrar no Orvya.');
        }
        $rate = app(RateLimitService::class);
        $emailKey = Crypto::sha256($email);
        $rate->hit("atende:codes:contact:{$this->contactId}", self::CODES_PER_CONTACT_PER_HOUR, 3600);
        $rate->hit("atende:codes:email:$emailKey", self::CODES_PER_EMAIL_PER_HOUR, 3600);
        $rate->hit("atende:codes:email-day:$emailKey", self::CODES_PER_EMAIL_PER_DAY, 86400);

        $user = User::admin()->where('email', $email)->first();
        $eligible = $user !== null && $user->platformRole === 'NONE';
        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $nonce = Crypto::token(16);
        Cache::put($this->key('code'), ['userId' => $eligible ? $user->id : null, 'nonce' => $nonce, 'hash' => self::codeHash($nonce, $code)], self::CODE_SECONDS);
        if ($eligible) {
            app(MailService::class)->send([
                'to' => $user->email,
                'template' => 'support.verification',
                'subject' => 'Seu código para o atendimento do Orvya',
                'html' => MailTemplates::mailTemplate('support.verification', 'Confirme que é você', '<p>Olá, '.MailTemplates::escapeHtml($user->name).'.</p><p>Para o atendimento do Orvya consultar e resolver o que você pediu na sua conta, informe este código na conversa:</p>'.MailTemplates::mailCode($code).'<p>O código vale por <strong>10 minutos</strong>. Informe-o somente na conversa que você mesmo iniciou, no chat do site ou no WhatsApp oficial do Orvya. A equipe do Orvya nunca pede este código por telefone e nunca pede a sua senha.</p><p>Se não pediu atendimento, ignore esta mensagem. Nada será feito na sua conta.</p>'),
            ]);
        }

        return [
            'feito' => true,
            'orientacao' => 'Se o e-mail for de uma conta do Orvya, chegou nele um código de 6 dígitos, válido por 10 minutos. Peça o código à pessoa e use orvya_confirmar_codigo. Se não chegar em alguns minutos, peça para conferir o spam e se ela entra no Orvya com outro e-mail.',
        ];
    }

    /** @return array<string, mixed> */
    public function confirmCode(string $code): array
    {
        $pending = Cache::get($this->key('code'));
        if (! is_array($pending)) {
            throw new SupportToolDenied('Não há código pendente nesta conversa, ou ele venceu. Peça o e-mail de novo e use orvya_identificar_pessoa.');
        }
        try {
            app(RateLimitService::class)->hit('atende:code-attempts:'.$pending['nonce'], self::CODE_ATTEMPTS, self::CODE_SECONDS);
        } catch (AppError $e) {
            if ($e->status !== 429) {
                throw $e;
            }
            Cache::forget($this->key('code'));
            throw new SupportToolDenied('O código foi digitado errado muitas vezes e foi cancelado. Use orvya_identificar_pessoa para mandar outro.');
        }
        $digits = preg_replace('/\D+/', '', $code) ?? '';
        $user = is_string($pending['userId']) && hash_equals($pending['hash'], self::codeHash($pending['nonce'], $digits)) ? User::admin()->find($pending['userId']) : null;
        if (! $user) {
            throw new SupportToolDenied('Código incorreto. Peça à pessoa para conferir o último e-mail do Orvya e digitar o código de novo.');
        }
        $person = SupportPerson::find($user->id, null);
        Cache::forget($this->key('code'));
        AtendePreviews::forget($this->conversationKey());
        Cache::put($this->key('link'), ['userId' => $user->id], self::LINK_SECONDS);
        $person->run(fn () => app(AuditService::class)->log([
            'action' => 'support.identity', 'entity' => 'User', 'entityId' => $user->id,
            'after' => ['canal' => $this->contactType === 'visitor' ? 'chat do site' : 'WhatsApp', 'contato_no_atendimento' => $this->contactId, 'conversa' => $this->conversation],
            'reason' => 'Código confirmado pela própria pessoa no atendimento',
        ]));

        return [
            'confirmado' => true,
            'pessoa' => ['nome' => $user->name, 'email' => $user->email],
            'orientacao' => 'As outras ferramentas já agem na conta desta pessoa. Comece por orvya_resumo_da_conta.',
        ];
    }

    /** @return array<string, mixed> */
    public function forget(): array
    {
        Cache::forget($this->key('link'));
        Cache::forget($this->key('code'));
        AtendePreviews::forget($this->conversationKey());
        $signed = $this->userId() !== null;

        return [
            'feito' => true,
            'orientacao' => $signed
                ? 'A identificação desta conversa vem do login da pessoa no app e continua valendo. Para tratar de outra conta, ela precisa sair do app e entrar com essa outra conta.'
                : 'A conversa não está mais ligada a nenhuma conta. Para continuar, identifique a pessoa de novo.',
        ];
    }

    /** A conversa daquele contato: a identidade e a prévia de uma não valem em outra. */
    public function conversationKey(): string
    {
        return "{$this->contactId}:{$this->conversation}";
    }

    private function key(string $what): string
    {
        return "atende:$what:{$this->conversationKey()}";
    }

    private static function signature(string $userId): string
    {
        return Crypto::hmac((string) config('orvya.encryption_key'), "atende-login:$userId");
    }

    private static function codeHash(string $nonce, string $code): string
    {
        return Crypto::hmac((string) config('orvya.encryption_key'), "atende-code:$nonce:$code");
    }
}
