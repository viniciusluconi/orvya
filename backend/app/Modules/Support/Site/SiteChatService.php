<?php

namespace App\Modules\Support\Site;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Core\Support\Phone;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\PublicTools\ProofOfWork;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportSettings;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Chat do site do lado do app, chamado pelo servidor do site (rotas `/public/site/chat*`, com a chave do site e o IP
 * do visitante repassado por ele). O visitante responde às etapas da conversa guiada (se já tem conta, o e-mail, o
 * telefone e a mensagem; nome opcional) e manda tudo junto com a prova de trabalho (desafio anti-robô do próprio
 * servidor); recebe um token que só sai nessa resposta e com ele consulta as mensagens novas e envia as próximas. O
 * mesmo chat dentro do app (ícone no canto, `/support/chat*`, com a chave `app` dos ajustes) usa a sessão no lugar do
 * token e da prova: uma conversa por usuário (`app:<id do usuário>`), reaberta como no WhatsApp. A conversa entra pelo
 * núcleo do atendimento, como as do WhatsApp: com as respostas com IA no site ligadas (e o assistente ativo), quem
 * responde primeiro é o assistente virtual; sem elas, fila "Aguardando a equipe", aviso por e-mail à equipe e as
 * respostas automáticas sem IA.
 *
 * Guardado: o contato (nome e e-mail quando informados, sem ligar a usuário do Orvya: o e-mail não prova identidade; só a
 * confirmação pelo código no e-mail da conta, com a IA, liga o contato; no app, o contato é o usuário logado, com
 * `userLink` APP), a conversa com o sha256 do token e, em `origin`, a página em que ela começou (só o caminho), a
 * conta e o telefone informados (no contato não, porque o telefone dele é a chave do WhatsApp), e as mensagens. Não
 * guarda IP, navegador, UTM nem identificador de clique; o IP só conta os limites no Redis (até um dia) e a presença
 * do visitante é uma chave no Redis que vence em 2 min.
 */
class SiteChatService
{
    public const TOKEN_HEADER = 'X-Chat-Token';

    public const TOKEN_PATTERN = '/^[A-Za-z0-9_-]{43}$/D';

    public const PAGE_PATTERN = '#^/[A-Za-z0-9/_.~%-]{0,299}$#D';

    public const MAX_TEXT = SiteChatChannel::MAX_TEXT;

    public const MAX_LINKS = 3;

    /** Mensagens por consulta. */
    public const PAGE = 100;

    public const PRESENCE_SECONDS = 120;

    /** Resposta à primeira etapa: já é cliente, está no teste grátis ou ainda não tem conta. */
    public const ACCOUNTS = ['client', 'trial', 'none'];

    /** Prefixo da chave da conversa do chat dentro do app (uma por usuário). */
    public const APP_KEY = 'app:';

    public function __construct(
        private SiteChatSettings $settings,
        private SupportSettings $support,
        private SupportConversationsService $conversations,
        private RateLimitService $rate,
    ) {}

    /**
     * Sempre, mesmo desligado. `assistant`: a IA responde agora (chave do site ligada e o assistente ligado, pronto e
     * dentro do teto do dia).
     *
     * @return array{enabled: bool, online: bool, hours: string, assistant: bool, contactField: string}
     */
    public function status(): array
    {
        return ['enabled' => $this->settings->enabled(), 'online' => $this->settings->online(), 'hours' => $this->support->hours(), 'assistant' => $this->settings->assistantActive(), 'contactField' => 'phone'];
    }

    public function assertEnabled(): void
    {
        if (! $this->settings->enabled()) {
            throw new AppError(503, 'CHAT_DISABLED', 'O chat do site está desligado.');
        }
    }

    /** @return array{algorithm: string, challenge: string, salt: string, maxnumber: int, signature: string} */
    public function challenge(): array
    {
        $this->assertEnabled();

        return ProofOfWork::create();
    }

    // ---------------------------------------------------------------- visitante

    /**
     * Começa a conversa: confere a isca e o texto, a prova de trabalho (de uso único) e os limites pelo IP do
     * visitante, cria o contato e a conversa e registra a mensagem pela entrada do núcleo, que a responde pela fila.
     *
     * @param  array{name?: string|null, email?: string|null, account?: string|null, phone?: string|null, message: string, page?: string|null, website?: mixed, altcha: string}  $input
     * @return array{token: string, status: string, online: bool, messages: list<array{id: string, seq: int, author: string, text: string, at: string}>}
     */
    public function start(string $ip, array $input): array
    {
        $this->assertEnabled();
        self::rejectBait($input);
        $text = self::text((string) $input['message'], 'message');
        $email = $input['email'] ?? null;
        $phone = self::phone($input['phone'] ?? null, $email === null);
        try {
            ProofOfWork::verify((string) $input['altcha']);
        } catch (AppError $e) {
            // O mesmo 403 da busca pela OAB, com o texto do chat.
            throw $e->errorCode === 'CHALLENGE_FAILED' ? new AppError(403, 'CHALLENGE_FAILED', 'Não foi possível confirmar que a mensagem veio de uma pessoa. Recarregue a página e tente de novo.') : $e;
        }
        $tooMany = 'Você começou muitas conversas em pouco tempo. Tente de novo mais tarde ou escreva para '.SupportSettings::SUPPORT_EMAIL.'.';
        $this->limit('site-chat:start-hour:ip:'.$ip, 3, 3600, $tooMany);
        $this->limit('site-chat:start-day:ip:'.$ip, 10, 86400, $tooMany);

        $token = Crypto::token(32);
        $name = trim((string) preg_replace('/\s+/u', ' ', self::clean((string) ($input['name'] ?? ''))));
        $origin = array_filter([
            'page' => self::page($input['page'] ?? null),
            'account' => in_array($input['account'] ?? null, self::ACCOUNTS, true) ? $input['account'] : null,
            'phone' => $phone,
        ], static fn ($v) => $v !== null);
        $now = Carbon::now();
        $c = Db::adminTx(static function () use ($email, $token, $name, $origin, $now): SupportConversation {
            $contact = SupportContact::admin()->create(['name' => $name !== '' ? mb_substr($name, 0, 80) : null, 'email' => $email, 'firstSeenAt' => $now, 'lastSeenAt' => $now]);

            return SupportConversation::admin()->create([
                'channel' => SiteChatChannel::KEY,
                'channelKey' => 'site:'.Crypto::token(16),
                'contactId' => $contact->id,
                'mode' => 'AI',
                'visitorTokenHash' => hash('sha256', $token),
                'origin' => $origin ?: null,
            ]);
        });
        // Fora da transação: a resposta pela fila precisa achar a mensagem gravada.
        $this->conversations->receiveIn($c, ['type' => 'text', 'body' => $text]);
        self::markPresent($c->id);
        $c->refresh();

        return ['token' => $token, 'status' => $c->closedAt ? 'closed' : 'open', 'online' => $this->settings->online(), 'messages' => array_map(self::message(...), $this->after($c, 0))];
    }

    /**
     * Consulta do visitante: as mensagens depois de `after` (até 100, em ordem), se o atendimento está aberto, se a
     * equipe está no horário e se alguém dela está digitando. Marca a presença do visitante, as mensagens enviadas até
     * `after` como lidas (o visitante já as recebeu) e as que vão nesta resposta como entregues.
     *
     * @return array{status: string, online: bool, typing: bool, messages: list<array{id: string, seq: int, author: string, text: string, at: string}>}
     */
    public function poll(?string $token, int $after): array
    {
        $this->assertEnabled();
        $hash = self::hashOf($token);
        $this->limit('site-chat:poll:'.substr($hash, 0, 32), 40, 60, 'Muitas consultas em pouco tempo. Aguarde um instante.');

        return $this->pollConversation($this->find($hash), $after);
    }

    /**
     * A consulta numa conversa já achada (pelo token no site, pelo usuário no app).
     *
     * @return array{status: string, online: bool, typing: bool, messages: list<array{id: string, seq: int, author: string, text: string, at: string}>}
     */
    private function pollConversation(SupportConversation $c, int $after): array
    {
        self::markPresent($c->id);
        $now = Carbon::now();
        if ($after > 0) {
            $seen = static fn () => SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->where('seq', '<=', $after)->whereIn('status', ['sent', 'delivered']);
            $seen()->whereNull('deliveredAt')->update(['deliveredAt' => $now]);
            $seen()->update(['status' => 'read', 'readAt' => $now]);
        }
        $messages = $this->after($c, $after);
        $delivered = array_values(array_map(static fn (SupportMessage $m) => $m->id, array_filter($messages, static fn (SupportMessage $m) => $m->direction === 'OUT' && $m->status === 'sent')));
        if ($delivered) {
            SupportMessage::admin()->whereIn('id', $delivered)->where('status', 'sent')->update(['status' => 'delivered', 'deliveredAt' => $now]);
        }

        return [
            'status' => $c->closedAt ? 'closed' : 'open',
            'online' => $this->settings->online($now),
            'typing' => (bool) $c->typingUntil?->isAfter($now),
            'messages' => array_map(self::message(...), $messages),
        ];
    }

    /**
     * Mensagem do visitante numa conversa já começada: confere a isca, o texto e os limites (pela conversa e pelo IP do
     * visitante) e entra pelo núcleo, como a primeira; o atendimento encerrado reabre, como no WhatsApp.
     *
     * @param  array{text: string, website?: mixed}  $input
     * @return array{message: array{id: string, seq: int, author: string, text: string, at: string}}
     */
    public function send(string $ip, ?string $token, array $input): array
    {
        $this->assertEnabled();
        $c = $this->find(self::hashOf($token));
        self::rejectBait($input);

        return $this->sendTo($c, (string) $input['text'], 'site-chat:messages:ip:'.$ip);
    }

    /**
     * Mensagem numa conversa já achada: o texto, o limite da conversa e o de quem escreve (o IP no site, o usuário no
     * app) e a entrada pelo núcleo.
     *
     * @return array{message: array{id: string, seq: int, author: string, text: string, at: string}}
     */
    private function sendTo(SupportConversation $c, string $raw, string $senderKey): array
    {
        $text = self::text($raw, 'text');
        $tooMany = 'Muitas mensagens em pouco tempo. Aguarde alguns minutos e tente de novo.';
        $this->limit('site-chat:messages:'.$c->id, 20, 600, $tooMany);
        $this->limit($senderKey, 60, 3600, $tooMany);
        $m = $this->conversations->receiveIn($c, ['type' => 'text', 'body' => $text])
            ?? throw Errors::conflict('MESSAGE_NOT_SAVED', 'Não foi possível enviar a mensagem. Tente de novo.');
        SupportContact::admin()->where('id', $c->contactId)->update(['lastSeenAt' => Carbon::now()]);
        self::markPresent($c->id);

        return ['message' => self::message($m)];
    }

    // ---------------------------------------------------------------- chat dentro do app (usuário logado)

    public function assertAppEnabled(): void
    {
        if (! $this->settings->appEnabled()) {
            throw new AppError(503, 'CHAT_DISABLED', 'O chat de suporte está desligado.');
        }
    }

    /**
     * Situação para o ícone do app: ligado, equipe no horário, o horário em texto, a IA, se o usuário tem atendimento
     * aberto, o telefone a sugerir (o último informado no chat ou o celular do perfil) e se é a prévia da equipe da
     * plataforma (sem atendimento: o painel não começa nem envia).
     *
     * @return array{enabled: bool, online: bool, hours: string, assistant: bool, open: bool, phone: string|null, preview: bool}
     */
    public function appStatus(User $user, bool $preview = false): array
    {
        $enabled = $this->settings->appEnabled();
        $c = $enabled && ! $preview ? $this->appConversation($user->id) : null;
        $saved = $c && is_array($c->origin) && is_string($c->origin['phone'] ?? null) ? $c->origin['phone'] : null;

        return [
            'enabled' => $enabled,
            'online' => $this->settings->online(),
            'hours' => $this->support->hours(),
            'assistant' => $enabled && $this->settings->assistantActive(),
            'open' => $c !== null && $c->closedAt === null,
            'phone' => $saved ?? ($user->phone ? Phone::e164($user->phone) : null),
            'preview' => $preview,
        ];
    }

    /**
     * Começa (ou reabre) o atendimento do usuário pelo app: o telefone e a mensagem; o nome e o e-mail são os da conta,
     * e a conta (cliente ou teste grátis) vem do escritório da sessão. Uma conversa por usuário, como no WhatsApp: a
     * mensagem nova entra na mesma, e a resposta traz só o que veio a partir dela.
     *
     * @param  array{phone: string, message: string, page?: mixed}  $input
     * @return array{status: string, online: bool, messages: list<array{id: string, seq: int, author: string, text: string, at: string}>}
     */
    public function appStart(User $user, ?string $tenantId, array $input): array
    {
        $this->assertAppEnabled();
        $text = self::text((string) $input['message'], 'message');
        $phone = self::phone($input['phone'], true);
        $tooMany = 'Você começou muitos atendimentos em pouco tempo. Tente de novo mais tarde ou escreva para '.SupportSettings::SUPPORT_EMAIL.'.';
        $this->limit('site-chat:app-start:user:'.$user->id, 10, 3600, $tooMany);

        $tenant = $tenantId ? Tenant::admin()->where('id', $tenantId)->first(['id', 'name', 'status']) : null;
        $origin = array_filter([
            'source' => 'app',
            'page' => self::page($input['page'] ?? null),
            'account' => $tenant ? ($tenant->status === 'TRIAL' ? 'trial' : 'client') : null,
            'phone' => $phone,
            'tenantId' => $tenant?->id,
            'tenantName' => $tenant ? mb_substr((string) $tenant->name, 0, 120) : null,
        ], static fn ($v) => $v !== null);
        $contact = ['name' => mb_substr((string) $user->name, 0, 80), 'nameSource' => 'USER', 'email' => mb_substr((string) $user->email, 0, 160), 'userId' => $user->id, 'userLink' => 'APP', 'lastSeenAt' => Carbon::now()];

        $c = $this->appConversation($user->id);
        if ($c) {
            SupportContact::admin()->where('id', $c->contactId)->update($contact);
            SupportConversation::admin()->where('id', $c->id)->update(['origin' => $origin]);
        } else {
            try {
                $c = Db::adminTx(static function () use ($user, $contact, $origin): SupportConversation {
                    $row = SupportContact::admin()->create($contact + ['firstSeenAt' => Carbon::now()]);

                    return SupportConversation::admin()->create([
                        'channel' => SiteChatChannel::KEY,
                        'channelKey' => self::APP_KEY.$user->id,
                        'contactId' => $row->id,
                        'mode' => 'AI',
                        'origin' => $origin,
                    ]);
                });
            } catch (UniqueConstraintViolationException) {
                // Duas abas ao mesmo tempo: a outra criou a conversa.
                $c = $this->appConversation($user->id) ?? throw Errors::conflict('MESSAGE_NOT_SAVED', 'Não foi possível enviar a mensagem. Tente de novo.');
            }
        }
        $from = (int) SupportMessage::admin()->where('conversationId', $c->id)->max('seq');
        $this->conversations->receiveIn($c, ['type' => 'text', 'body' => $text]);
        self::markPresent($c->id);
        $c->refresh();

        return ['status' => $c->closedAt ? 'closed' : 'open', 'online' => $this->settings->online(), 'messages' => array_map(self::message(...), $this->after($c, $from))];
    }

    /**
     * Consulta do app. A conversa é uma só por usuário: sem `after`, começa no atendimento atual (a mensagem que o
     * abriu, gravada logo antes de `openedAt`), e não no histórico inteiro.
     *
     * @return array{status: string, online: bool, typing: bool, messages: list<array{id: string, seq: int, author: string, text: string, at: string}>}
     */
    public function appPoll(User $user, int $after): array
    {
        $this->assertAppEnabled();
        $this->limit('site-chat:app-poll:user:'.$user->id, 40, 60, 'Muitas consultas em pouco tempo. Aguarde um instante.');
        $c = $this->appConversation($user->id) ?? throw self::notFound();
        if ($after === 0 && $c->openedAt) {
            $opening = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->where('createdAt', '<=', $c->openedAt)->max('seq');
            $after = $opening ? max(0, (int) $opening - 1) : 0;
        }

        return $this->pollConversation($c, $after);
    }

    /**
     * @param  array{text: string}  $input
     * @return array{message: array{id: string, seq: int, author: string, text: string, at: string}}
     */
    public function appSend(User $user, array $input): array
    {
        $this->assertAppEnabled();
        $c = $this->appConversation($user->id) ?? throw self::notFound();

        return $this->sendTo($c, (string) $input['text'], 'site-chat:app-messages:user:'.$user->id);
    }

    private function appConversation(string $userId): ?SupportConversation
    {
        return SupportConversation::admin()->where('channel', SiteChatChannel::KEY)->where('channelKey', self::APP_KEY.$userId)->first();
    }

    // ---------------------------------------------------------------- presença

    /** O visitante consultou ou escreveu há menos de 2 min (chave no Redis, sem coluna). Nunca lança. */
    public static function markPresent(string $conversationId): void
    {
        try {
            Redis::connection()->setex('site-chat:presence:'.$conversationId, self::PRESENCE_SECONDS, '1');
        } catch (Throwable $e) {
            Log::info('Chat do site: presença do visitante não marcada', ['conversation' => $conversationId, 'error' => $e->getMessage()]);
        }
    }

    public static function present(string $conversationId): bool
    {
        try {
            return (bool) Redis::connection()->exists('site-chat:presence:'.$conversationId);
        } catch (Throwable) {
            return false;
        }
    }

    // ---------------------------------------------------------------- texto

    /**
     * Texto como fica guardado: sem caracteres de controle (a quebra de linha fica; a tabulação vira espaço) nem os que
     * invertem a direção do texto, sem espaços no fim das linhas, com no máximo duas linhas em branco seguidas e aparado.
     */
    public static function clean(string $text): string
    {
        $text = str_replace(["\r\n", "\r", "\t"], ["\n", "\n", ' '], $text);
        $text = (string) preg_replace('/[^\P{Cc}\n]|[\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', '', $text);
        $text = (string) preg_replace('/[ \x{00A0}]+$/mu', '', $text);
        $text = (string) preg_replace('/\n{4,}/', "\n\n\n", $text);

        return (string) preg_replace('/^[\s\x{00A0}]+|[\s\x{00A0}]+$/u', '', $text);
    }

    /** Links na mensagem: cada endereço com http(s):// ou começado por www. conta uma vez. */
    public static function links(string $text): int
    {
        return (int) preg_match_all('~(?:https?://|\bwww\.)\S*~iu', $text);
    }

    /** Mensagem limpa, de 1 a 1.000 caracteres e com até 3 links. */
    private static function text(string $raw, string $field): string
    {
        $text = self::clean($raw);
        if ($text === '') {
            throw Errors::field($field, 'Escreva a mensagem.');
        }
        if (mb_strlen($text) > self::MAX_TEXT) {
            throw Errors::field($field, 'A mensagem passa de 1.000 caracteres.');
        }
        if (self::links($text) > self::MAX_LINKS) {
            throw new AppError(400, 'TOO_MANY_LINKS', 'Envie no máximo 3 links por mensagem.');
        }

        return $text;
    }

    /**
     * Campo isca (`website`), escondido no formulário do site: preenchido, quem enviou é robô, e a recusa não diz o
     * motivo.
     *
     * @param  array<string, mixed>  $input
     */
    public static function rejectBait(array $input): void
    {
        $bait = $input['website'] ?? null;
        if (is_string($bait) ? trim($bait) !== '' : ($bait !== null && $bait !== false)) {
            throw new AppError(400, 'MESSAGE_REJECTED', 'Não foi possível enviar a mensagem.');
        }
    }

    /**
     * Telefone informado no chat, em E.164 só com dígitos (brasileiro com DDD, ou de outro país com "+"); vazio é null
     * quando não é obrigatório.
     */
    private static function phone(mixed $raw, bool $required): ?string
    {
        $raw = is_string($raw) ? trim($raw) : '';
        if ($raw === '') {
            return $required ? throw Errors::field('phone', 'Informe o telefone.') : null;
        }

        return Phone::e164($raw) ?? throw Errors::field('phone', 'Confira o telefone: use o DDD e o número, como (11) 91234-5678.');
    }

    /** Só o caminho da página (sem a busca e o fragmento, onde ficariam UTM e identificadores de clique). */
    private static function page(mixed $page): ?string
    {
        if (! is_string($page)) {
            return null;
        }
        $path = trim(explode('#', explode('?', $page, 2)[0], 2)[0]);

        return preg_match(self::PAGE_PATTERN, $path) ? $path : null;
    }

    // ---------------------------------------------------------------- apoio

    /** Token no formato (43 caracteres em base64url) e o sha256 dele; fora do formato, como desconhecido. */
    private static function hashOf(?string $token): string
    {
        if (! is_string($token) || ! preg_match(self::TOKEN_PATTERN, $token)) {
            throw self::notFound();
        }

        return hash('sha256', $token);
    }

    private function find(string $hash): SupportConversation
    {
        return SupportConversation::admin()->where('visitorTokenHash', $hash)->where('channel', SiteChatChannel::KEY)->first() ?? throw self::notFound();
    }

    private static function notFound(): AppError
    {
        return Errors::notFound('Conversa não encontrada. Comece uma nova conversa.', 'CHAT_NOT_FOUND');
    }

    /** Limite do chat com a mensagem dele (sem Redis, o 503 do limitador segue como está). */
    private function limit(string $key, int $max, int $windowSec, string $message): void
    {
        try {
            $this->rate->hit($key, $max, $windowSec);
        } catch (AppError $e) {
            throw $e->errorCode === 'RATE_LIMITED' ? Errors::rateLimited($message) : $e;
        }
    }

    /**
     * Mensagens que o visitante vê, depois de `after`: as dele e as enviadas (da equipe e as automáticas), sem as que
     * falharam.
     *
     * @return list<SupportMessage>
     */
    private function after(SupportConversation $c, int $after): array
    {
        return SupportMessage::admin()->where('conversationId', $c->id)->where('seq', '>', $after)->whereNotNull('body')
            ->where(static fn ($q) => $q->where('direction', 'IN')->orWhere('status', '!=', 'failed'))
            ->orderBy('seq')->limit(self::PAGE)->get(['id', 'seq', 'direction', 'author', 'body', 'status', 'createdAt'])->all();
    }

    /**
     * Mensagem para o site: VISITOR (o visitante), TEAM (a equipe, sem o nome de quem respondeu), ASSISTANT (o
     * assistente virtual) ou SYSTEM (as respostas automáticas).
     *
     * @return array{id: string, seq: int, author: string, text: string, at: string}
     */
    public static function message(SupportMessage $m): array
    {
        return [
            'id' => $m->id,
            'seq' => (int) $m->seq,
            'author' => $m->direction === 'IN' ? 'VISITOR' : match ($m->author) {
                'TEAM' => 'TEAM',
                'AI' => 'ASSISTANT',
                default => 'SYSTEM',
            },
            'text' => (string) $m->body,
            'at' => $m->createdAt->toIso8601ZuluString('millisecond'),
        ];
    }
}
