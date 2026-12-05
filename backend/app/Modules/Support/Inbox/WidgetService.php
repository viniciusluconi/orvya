<?php

namespace App\Modules\Support\Inbox;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Core\Support\Phone;
use App\Models\SupportContact;
use App\Models\SupportContactInbox;
use App\Models\SupportConversation;
use App\Models\SupportInbox;
use App\Models\SupportMessage;
use App\Models\User;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportEvents;
use App\Modules\Support\SupportMedia;
use App\Modules\Support\SupportReactions;
use App\Modules\Support\SupportRecorder;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * API pública do widget (como a `api/v1/widget/*` do Chatwoot), chamada pela página do widget (`/widget`, num iframe
 * no site ou app) com o token público da caixa e, depois da primeira mensagem ou do `setUser`, o token do visitante
 * ({@see WidgetToken}). O visitante só nasce quando escreve ou se identifica: abrir o widget não cria contato.
 *
 * - Mensagens: texto, arquivo e a resposta aos botões (a nota do atendimento) entram pelo núcleo do atendimento, como
 *   as do WhatsApp (fila "Aguardando a equipe", aviso à equipe e, na Fase 3, o Amicus).
 * - Identidade: `setUser` com o identificador do site ou app. Com o HMAC certo (`identifierHash`), a conversa passa para
 *   o contato desse identificador (ou do celular informado) e, na caixa que liga usuários do Orvya, ao usuário. Sem o
 *   HMAC, só o contato do próprio visitante recebe o nome, o e-mail e os atributos (nunca junta com outro contato nem
 *   grava o identificador).
 * - Limites por IP e por visitante; o Origin e os domínios permitidos ficam no `frame-ancestors` da página do widget.
 */
class WidgetService
{
    /** Mensagens por consulta. */
    public const PAGE = 50;

    public function __construct(
        private SupportInboxesService $inboxes,
        private SupportConversationsService $conversations,
        private SupportRecorder $recorder,
        private SupportMedia $media,
        private SupportEvents $events,
        private RateLimitService $rate,
        private MailService $mail,
    ) {}

    // ---------------------------------------------------------------- caixa e visitante

    public function inbox(string $websiteToken): SupportInbox
    {
        $inbox = $this->inboxes->byToken($websiteToken);
        if (! $inbox) {
            throw Errors::notFound('Widget não encontrado.');
        }
        if (! $inbox->enabled) {
            throw new AppError(503, 'WIDGET_DISABLED', 'O chat está desligado no momento.');
        }

        return $inbox;
    }

    /** O visitante do token nesta caixa (null: sem token ou de outra caixa). */
    public function visitor(SupportInbox $inbox, ?string $token): ?SupportContactInbox
    {
        $id = WidgetToken::parse($token);

        return $id ? SupportContactInbox::admin()->where('id', $id)->where('inboxId', $inbox->id)->first() : null;
    }

    private function requireVisitor(SupportInbox $inbox, ?string $token): SupportContactInbox
    {
        return $this->visitor($inbox, $token) ?? throw new AppError(401, 'WIDGET_TOKEN_INVALID', 'Sessão do chat inválida. Recarregue a página.');
    }

    /** Visitante novo: contato sem nome e o identificador do navegador (limite por IP contra robôs). */
    private function newVisitor(SupportInbox $inbox, string $ip): SupportContactInbox
    {
        $this->rate->hit('widget:visitor:ip:'.$ip, 20, 3600);
        $now = Carbon::now();

        return Db::adminTx(static function () use ($inbox, $now): SupportContactInbox {
            $contact = SupportContact::admin()->create(['firstSeenAt' => $now, 'lastSeenAt' => $now]);

            return SupportContactInbox::admin()->create(['contactId' => $contact->id, 'inboxId' => $inbox->id, 'sourceId' => Crypto::token(16)]);
        });
    }

    private function conversationOf(SupportContactInbox $v): ?SupportConversation
    {
        return SupportConversation::admin()->where('channel', WebsiteChannel::KEY)->where('channelKey', 'web:'.$v->id)->first();
    }

    // ---------------------------------------------------------------- configuração

    /**
     * O que a página do widget lê ao abrir: a caixa (aparência, mensagens, formulário inicial, horário), o visitante
     * (quando o token confere) e a conversa com as últimas mensagens.
     *
     * @return array<string, mixed>
     */
    public function config(SupportInbox $inbox, ?string $token): array
    {
        $v = $this->visitor($inbox, $token);
        $c = $v ? $this->conversationOf($v) : null;

        return [
            'inbox' => $this->publicInbox($inbox),
            'visitor' => $v ? $this->publicVisitor($v) : null,
            'conversation' => $c ? $this->state($c) + ['messages' => $this->messages($c, 0)] : null,
        ];
    }

    /** @return array<string, mixed> */
    public function publicInbox(SupportInbox $inbox): array
    {
        $s = InboxSettings::of($inbox);
        $online = InboxSettings::online($inbox);

        return [
            'name' => $inbox->name,
            'color' => $s['color'],
            'position' => $s['position'],
            'launcher' => $s['launcher'],
            'launcherTitle' => $s['launcherTitle'],
            'welcomeTitle' => $s['welcomeTitle'],
            'welcomeTagline' => $s['welcomeTagline'],
            'greeting' => $s['greetingEnabled'] && $s['greetingMessage'] !== '' ? $s['greetingMessage'] : null,
            'replyTime' => $s['replyTime'],
            'replyTimeLabel' => InboxSettings::REPLY_TIME_LABELS[$s['replyTime']],
            'online' => $online,
            'awayMessage' => $online ? null : ($s['awayMessage'] ?: null),
            'preChat' => $s['preChat'],
            'csat' => $s['csat'],
            'attachments' => $s['attachments'],
            'endConversation' => $s['endConversation'],
            'hmacMandatory' => (bool) $inbox->hmacMandatory,
            'maxText' => WebsiteChannel::MAX_TEXT,
            'maxUpload' => SupportMedia::MAX_UPLOAD,
            'captain' => (bool) $inbox->getAttribute('captainAssistantId'),
        ];
    }

    /** @return array{token: string, name: string|null, email: string|null, identified: bool} */
    private function publicVisitor(SupportContactInbox $v): array
    {
        $contact = SupportContact::admin()->where('id', $v->contactId)->first();

        return ['token' => WidgetToken::issue($v->id), 'name' => $contact?->name, 'email' => $contact?->email, 'identified' => (bool) $v->hmacVerified];
    }

    /** @return array{status: string, typing: bool, online: bool, ratingRequested: bool, rating: int|null} */
    private function state(SupportConversation $c): array
    {
        $now = Carbon::now();
        $inbox = WebsiteChannel::inbox($c);

        return [
            'status' => $c->closedAt ? 'resolved' : 'open',
            'typing' => (bool) $c->typingUntil?->isAfter($now),
            'online' => $inbox ? InboxSettings::online($inbox, $now) : false,
            'ratingRequested' => (bool) $c->ratingRequestedAt,
            'rating' => $c->rating,
        ];
    }

    // ---------------------------------------------------------------- mensagens

    /**
     * Mensagens depois de `after` (até 50, em ordem) ou, com `before`, as anteriores. Marca as enviadas até `after`
     * como lidas (o visitante já as recebeu) e as desta resposta como entregues.
     *
     * @return array<string, mixed>
     */
    public function poll(SupportInbox $inbox, ?string $token, int $after, ?int $before = null): array
    {
        $v = $this->requireVisitor($inbox, $token);
        $this->rate->hit('widget:poll:'.$v->id, 60, 60);
        $c = $this->conversationOf($v);
        if (! $c) {
            return ['conversation' => null];
        }
        $now = Carbon::now();
        if ($after > 0) {
            $this->seenUpTo($c, $after, $now);
        }
        $messages = $this->messages($c, $after, $before);
        $delivered = array_values(array_filter(array_map(static fn (array $m) => $m['direction'] === 'OUT' && $m['status'] === 'sent' ? $m['id'] : null, $messages)));
        if ($delivered) {
            SupportMessage::admin()->whereIn('id', $delivered)->where('status', 'sent')->update(['status' => 'delivered', 'deliveredAt' => $now]);
        }

        return ['conversation' => $this->state($c) + ['messages' => $messages]];
    }

    private function seenUpTo(SupportConversation $c, int $seq, Carbon $now): void
    {
        $seen = static fn () => SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->where('seq', '<=', $seq)->whereIn('status', ['sent', 'delivered']);
        $seen()->whereNull('deliveredAt')->update(['deliveredAt' => $now]);
        $seen()->update(['status' => 'read', 'readAt' => $now]);
        SupportConversation::admin()->where('id', $c->id)->update(['contactSeenAt' => $now]);
    }

    /** @return list<array<string, mixed>> */
    private function messages(SupportConversation $c, int $after, ?int $before = null): array
    {
        $q = SupportMessage::admin()->where('conversationId', $c->id)->where(static fn ($w) => $w->where('direction', 'IN')->orWhere('status', '!=', 'failed'));
        if ($before !== null) {
            $rows = $q->where('seq', '<', $before)->orderByDesc('seq')->limit(self::PAGE)->get()->reverse()->values();
        } elseif ($after > 0) {
            $rows = $q->where('seq', '>', $after)->orderBy('seq')->limit(self::PAGE)->get();
        } else {
            $rows = $q->orderByDesc('seq')->limit(self::PAGE)->get()->reverse()->values();
        }
        $senders = User::admin()->whereIn('id', $rows->pluck('senderId')->filter()->unique()->values()->all())->get(['id', 'name', 'nickname'])->keyBy('id');

        return $rows->map(static function (SupportMessage $m) use ($senders) {
            $sender = $m->senderId ? ($senders[$m->senderId] ?? null) : null;
            $media = is_array($m->media) ? $m->media : null;

            return [
                'id' => $m->id,
                'seq' => (string) $m->seq,
                'direction' => $m->direction,
                'author' => $m->author,
                'senderName' => match (true) {
                    $m->author === 'TEAM' && $sender !== null => (string) ($sender->nickname ?: strtok((string) $sender->name, ' ')),
                    $m->author === 'AI' => 'Amicus',
                    default => null,
                },
                'type' => $m->type,
                'text' => $m->body,
                'file' => $media && isset($media['storageKey']) ? ['type' => $media['type'] ?? 'document', 'name' => $media['name'] ?? 'arquivo', 'mime' => $media['mime'] ?? null, 'size' => $media['size'] ?? null] : null,
                'interactive' => is_array($m->interactive) && $m->direction === 'OUT' ? $m->interactive : null,
                'reactions' => SupportReactions::of($m),
                'status' => $m->status,
                'at' => $m->createdAt->toIso8601ZuluString('millisecond'),
            ];
        })->values()->all();
    }

    /**
     * Mensagem do visitante: cria o visitante (sem token) e a conversa (na primeira), grava a saudação da caixa antes
     * da primeira mensagem e entra pelo núcleo. A resposta aos botões manda `replyId` (a nota do atendimento).
     *
     * @param  array{text?: string|null, replyId?: string|null, page?: string|null, locale?: string|null, contact?: array{name?: string|null, email?: string|null, phone?: string|null}|null}  $input
     * @return array<string, mixed>
     */
    public function send(SupportInbox $inbox, ?string $token, string $ip, array $input): array
    {
        $text = trim((string) ($input['text'] ?? ''));
        $replyId = $input['replyId'] ?? null;
        if ($text === '' && ! $replyId) {
            throw Errors::field('text', 'Escreva a mensagem.');
        }
        $v = $token !== null && $token !== '' ? $this->requireVisitor($inbox, $token) : $this->newVisitor($inbox, $ip);
        $this->limits($v, $ip);
        if (! empty($input['contact'])) {
            $this->applyContact($inbox, $v, $input['contact'], false);
        }
        $c = $this->open($inbox, $v, $input);
        $title = null;
        if ($replyId) {
            $title = $this->replyTitle($c, (string) $replyId) ?? throw Errors::field('replyId', 'Opção inválida.');
        }
        $m = $this->conversations->receiveIn($c, array_filter(['type' => $replyId ? 'interactive' : 'text', 'body' => $replyId ? $title : mb_substr($text, 0, WebsiteChannel::MAX_TEXT), 'interactive' => $replyId ? ['id' => $replyId, 'title' => $title] : null]))
            ?? throw Errors::conflict('MESSAGE_NOT_SAVED', 'Não foi possível enviar a mensagem. Tente de novo.');
        SupportContact::admin()->where('id', $v->contactId)->update(['lastSeenAt' => Carbon::now()]);
        SupportConversation::admin()->where('id', $c->id)->update(['contactTypingUntil' => null]);

        return ['visitor' => $this->publicVisitor($v->refresh()), 'conversation' => $this->state($c->refresh()) + ['messages' => $this->messages($c, 0)], 'message' => ['id' => $m->id, 'seq' => (string) $m->seq]];
    }

    /** O título do botão enviado nesta conversa (a pessoa só responde ao que recebeu). */
    private function replyTitle(SupportConversation $c, string $replyId): ?string
    {
        $sent = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->where('type', 'interactive')->orderByDesc('seq')->limit(5)->get();
        foreach ($sent as $m) {
            $i = is_array($m->interactive) ? $m->interactive : [];
            foreach (array_merge($i['buttons'] ?? [], $i['rows'] ?? []) as $option) {
                if (($option['id'] ?? null) === $replyId) {
                    return (string) $option['title'];
                }
            }
        }

        return null;
    }

    private function limits(SupportContactInbox $v, string $ip): void
    {
        $tooMany = 'Muitas mensagens em pouco tempo. Aguarde um instante e tente de novo.';
        try {
            $this->rate->hit('widget:messages:'.$v->id, 30, 300);
            $this->rate->hit('widget:messages:ip:'.$ip, 120, 3600);
        } catch (AppError $e) {
            throw $e->status === 429 ? new AppError(429, 'RATE_LIMITED', $tooMany) : $e;
        }
    }

    /**
     * A conversa do visitante (criada na primeira mensagem, com a caixa e a página de início). Na primeira, a saudação
     * da caixa entra antes, como resposta automática.
     *
     * @param  array{page?: string|null, locale?: string|null}  $input
     */
    private function open(SupportInbox $inbox, SupportContactInbox $v, array $input): SupportConversation
    {
        $c = $this->conversations->conversation(WebsiteChannel::KEY, 'web:'.$v->id, $v->contactId);
        if ($c->inboxId !== $inbox->id || $c->meta === null) {
            $meta = array_filter(['page' => self::page($input['page'] ?? null), 'locale' => self::locale($input['locale'] ?? null)]);
            $c->update(['inboxId' => $inbox->id, 'meta' => $meta ?: (object) []]);
        }
        $s = InboxSettings::of($inbox);
        if ($s['greetingEnabled'] && $s['greetingMessage'] !== '' && ! SupportMessage::admin()->where('conversationId', $c->id)->exists()) {
            $m = $this->recorder->outgoing($c, ['author' => 'SYSTEM', 'action' => 'greeting', 'type' => 'text', 'body' => $s['greetingMessage']]);
            $m->update(['status' => 'sent', 'sentAt' => Carbon::now()]);
        }

        return $c->refresh();
    }

    /**
     * Arquivo do visitante (imagem, vídeo, áudio ou documento), com legenda, quando a caixa aceita anexos.
     *
     * @return array<string, mixed>
     */
    public function upload(SupportInbox $inbox, ?string $token, string $ip, UploadFile $file, ?string $caption): array
    {
        if (! InboxSettings::of($inbox)['attachments']) {
            throw Errors::rule('WIDGET_ATTACHMENTS_OFF', 'Este chat não aceita arquivos.');
        }
        [$type, $mime] = SupportMedia::detect($file->buffer, $file->originalname) ?? throw Errors::field('file', 'Formato não aceito. Envie imagem (JPG, PNG, WEBP), vídeo (MP4), áudio ou documento (PDF, Word, Excel, PowerPoint, TXT).');
        $max = SupportMedia::TYPES[$type]['max'];
        if ($file->size > $max * 1024 * 1024) {
            throw Errors::field('file', SupportMedia::TYPES[$type]['label']." de até {$max} MB: o arquivo é maior.");
        }
        $v = $token !== null && $token !== '' ? $this->requireVisitor($inbox, $token) : $this->newVisitor($inbox, $ip);
        $this->limits($v, $ip);
        $this->rate->hit('widget:files:'.$v->id, 20, 3600);
        $c = $this->open($inbox, $v, []);
        $media = ['type' => $type, 'mime' => $mime, 'name' => SupportMedia::fileName($file->originalname, $mime), 'size' => $file->size];
        $m = $this->conversations->receiveIn($c, ['type' => $type, 'body' => $caption !== null && trim($caption) !== '' ? mb_substr(trim($caption), 0, 1024) : null, 'media' => $media])
            ?? throw Errors::conflict('MESSAGE_NOT_SAVED', 'Não foi possível enviar o arquivo. Tente de novo.');
        $key = SupportMedia::key($c->id, 'IN', $m->id);
        try {
            $this->media->put($key, $file->buffer);
            $m->update(['media' => $media + ['storageKey' => $key]]);
        } catch (Throwable) {
            $m->update(['media' => $media + ['error' => 'O arquivo não foi guardado.']]);
        }

        return ['visitor' => $this->publicVisitor($v), 'conversation' => $this->state($c->refresh()) + ['messages' => $this->messages($c, 0)]];
    }

    /**
     * Arquivo de uma mensagem da conversa do visitante.
     *
     * @return array{0: string, 1: string, 2: string} conteúdo, formato e nome
     */
    public function file(SupportInbox $inbox, ?string $token, string $messageId): array
    {
        $v = $this->requireVisitor($inbox, $token);
        $c = $this->conversationOf($v) ?? throw Errors::notFound('Arquivo não encontrado.');

        return $this->conversations->file($c, $messageId);
    }

    // ---------------------------------------------------------------- digitando, visto, encerrar e transcrição

    public function typing(SupportInbox $inbox, ?string $token, bool $on): void
    {
        $v = $this->requireVisitor($inbox, $token);
        $this->rate->hit('widget:typing:'.$v->id, 30, 60);
        $c = $this->conversationOf($v);
        if ($c) {
            $c->update(['contactTypingUntil' => $on ? Carbon::now()->addSeconds(WebsiteChannel::TYPING_SECONDS) : null]);
        }
    }

    public function seen(SupportInbox $inbox, ?string $token): void
    {
        $v = $this->requireVisitor($inbox, $token);
        $c = $this->conversationOf($v);
        $last = $c ? SupportMessage::admin()->where('conversationId', $c->id)->max('seq') : null;
        if ($c && $last !== null) {
            $this->seenUpTo($c, (int) $last, Carbon::now());
        }
    }

    /**
     * Reação do visitante a uma mensagem da própria conversa (um emoji; o mesmo de novo, ou nulo, tira).
     *
     * @return array{reactions: array<string, string>|null}
     */
    public function react(SupportInbox $inbox, ?string $token, string $messageId, ?string $emoji): array
    {
        $v = $this->requireVisitor($inbox, $token);
        $c = $this->conversationOf($v) ?? throw Errors::notFound('Mensagem não encontrada.');
        $m = SupportMessage::admin()->where('conversationId', $c->id)->where('id', $messageId)->first() ?? throw Errors::notFound('Mensagem não encontrada.');

        return ['reactions' => SupportReactions::set($m, 'visitor', $emoji)];
    }

    /** O visitante encerra a conversa (botão "Encerrar conversa"): volta para o atendimento automático e pede a nota. */
    public function end(SupportInbox $inbox, ?string $token): array
    {
        if (! InboxSettings::of($inbox)['endConversation']) {
            throw Errors::rule('WIDGET_END_OFF', 'Este chat não permite encerrar a conversa.');
        }
        $v = $this->requireVisitor($inbox, $token);
        $c = $this->conversationOf($v) ?? throw Errors::notFound('Conversa não encontrada.');
        if (! $c->closedAt) {
            $this->conversations->close($c, 'visitante');
            $c->update(['mode' => 'AI', 'assignedToId' => null, 'handoffReason' => null, 'handoffAt' => null]);
            $this->conversations->requestRatingIfEnabled($c->refresh(), null);
        }

        return ['conversation' => $this->state($c->refresh()) + ['messages' => $this->messages($c, 0)]];
    }

    /** Transcrição da conversa para o e-mail do contato (só o e-mail já informado, nunca outro). */
    public function transcript(SupportInbox $inbox, ?string $token): void
    {
        $v = $this->requireVisitor($inbox, $token);
        $this->rate->hit('widget:transcript:'.$v->id, 3, 3600);
        $contact = SupportContact::admin()->where('id', $v->contactId)->first();
        $c = $this->conversationOf($v);
        if (! $contact?->email || ! $c) {
            throw Errors::rule('WIDGET_TRANSCRIPT_NO_EMAIL', 'Informe o seu e-mail para receber a conversa.');
        }
        $rows = SupportMessage::admin()->where('conversationId', $c->id)->where(static fn ($w) => $w->where('direction', 'IN')->orWhere('status', '!=', 'failed'))
            ->orderBy('seq')->limit(500)->get();
        $lines = $rows->map(static function (SupportMessage $m) {
            $who = $m->direction === 'IN' ? 'Você' : ($m->author === 'AI' ? 'Amicus' : 'Equipe');
            $text = $m->body !== null && $m->body !== '' ? $m->body : '['.(SupportMedia::TYPE_LABELS[$m->type] ?? 'Arquivo').']';

            return '<p><strong>'.MailTemplates::escapeHtml($who).'</strong> <small>'.$m->createdAt->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i').'</small><br>'.nl2br(MailTemplates::escapeHtml((string) $text)).'</p>';
        })->implode('');
        $html = MailTemplates::mailTemplate('support.transcript', 'A sua conversa com '.MailTemplates::escapeHtml($inbox->name), '<p>Esta é a cópia da sua conversa pelo chat.</p>'.$lines);
        $this->mail->send(['to' => $contact->email, 'subject' => 'A sua conversa com '.$inbox->name, 'template' => 'support.transcript', 'html' => $html]);
        $this->events->log($c, 'support.transcript');
    }

    // ---------------------------------------------------------------- identidade

    /**
     * `setUser` do SDK: identificador, nome, e-mail, celular e atributos. Com o HMAC certo, a identidade vale (junta com
     * o contato do identificador ou do celular e, na caixa que liga usuários do Orvya, com o usuário). Sem o HMAC, só o
     * contato deste visitante muda (e a caixa com HMAC obrigatório recusa).
     *
     * @param  array{identifier: string, identifierHash?: string|null, name?: string|null, email?: string|null, phone?: string|null, customAttributes?: array<string, mixed>|null}  $input
     * @return array<string, mixed>
     */
    public function setUser(SupportInbox $inbox, ?string $token, string $ip, array $input): array
    {
        $verified = $this->verified($inbox, $input['identifier'], $input['identifierHash'] ?? null);
        if (! $verified && $inbox->hmacMandatory) {
            throw new AppError(401, 'WIDGET_IDENTITY_INVALID', 'Não foi possível confirmar a identidade no chat.');
        }
        $v = $this->visitor($inbox, $token);
        if (! $v && $verified) {
            // O mesmo usuário em outro navegador: volta para o visitante que já tinha nesta caixa.
            $known = SupportContact::admin()->where('identifier', $input['identifier'])->first();
            $v = $known ? SupportContactInbox::admin()->where('contactId', $known->id)->where('inboxId', $inbox->id)->where('hmacVerified', true)->orderByDesc('updatedAt')->first() : null;
        }
        $v ??= $this->newVisitor($inbox, $ip);
        $this->rate->hit('widget:identify:'.$v->id, 30, 3600);
        $v = $this->applyContact($inbox, $v, $input, $verified);

        return ['visitor' => $this->publicVisitor($v), 'conversation' => ($c = $this->conversationOf($v)) ? $this->state($c) + ['messages' => $this->messages($c, 0)] : null];
    }

    /** Atualiza o contato pelo formulário inicial (`setUser` sem identificador): nunca junta contatos. */
    public function updateContact(SupportInbox $inbox, ?string $token, array $input): array
    {
        $v = $this->requireVisitor($inbox, $token);
        $this->rate->hit('widget:identify:'.$v->id, 30, 3600);
        $v = $this->applyContact($inbox, $v, $input, false);

        return ['visitor' => $this->publicVisitor($v)];
    }

    public function verified(SupportInbox $inbox, string $identifier, ?string $hash): bool
    {
        if (! $inbox->hmacSecretEnc || ! is_string($hash) || $hash === '') {
            return false;
        }

        return hash_equals(hash_hmac('sha256', $identifier, Crypto::decrypt($inbox->hmacSecretEnc)), strtolower($hash));
    }

    /**
     * @param  array{identifier?: string|null, name?: string|null, email?: string|null, phone?: string|null, customAttributes?: array<string, mixed>|null}  $input
     */
    private function applyContact(SupportInbox $inbox, SupportContactInbox $v, array $input, bool $verified): SupportContactInbox
    {
        return Db::adminTx(function () use ($inbox, $v, $input, $verified): SupportContactInbox {
            $contact = SupportContact::admin()->where('id', $v->contactId)->lockForUpdate()->firstOrFail();
            $identifier = isset($input['identifier']) && $input['identifier'] !== '' ? (string) $input['identifier'] : null;
            $phone = isset($input['phone']) && $input['phone'] !== '' ? Phone::e164((string) $input['phone']) : null;
            if ($verified && $identifier !== null) {
                Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['support-contact:i:'.$identifier]);
                // O contato do identificador e, depois, o do celular: a mesma pessoa, juntos no que já existia.
                foreach ([SupportContact::admin()->where('identifier', $identifier)->first(), $phone ? SupportContact::admin()->where('phone', $phone)->first() : null] as $target) {
                    if ($target && $target->id !== $contact->id) {
                        $contact = $this->merge($contact, $target);
                    }
                }
                $v->update(['contactId' => $contact->id, 'hmacVerified' => true]);
            }
            $changes = [];
            // Sem o HMAC, o identificador não é gravado: ninguém reserva a identidade de outro.
            if ($verified && $identifier !== null && ! $contact->identifier && ! SupportContact::admin()->where('identifier', $identifier)->where('id', '!=', $contact->id)->exists()) {
                $changes['identifier'] = $identifier;
            }
            $name = trim((string) preg_replace('/\s+/u', ' ', (string) ($input['name'] ?? '')));
            if ($name !== '' && ($verified || ! in_array($contact->nameSource, ['MANUAL', 'USER'], true))) {
                if ($contact->nameSource !== 'MANUAL') {
                    $changes += ['name' => mb_substr($name, 0, 80), 'nameSource' => 'WIDGET'];
                }
            }
            $email = isset($input['email']) && is_string($input['email']) && $input['email'] !== '' ? mb_strtolower(trim($input['email'])) : null;
            if ($email && ($verified || ! $contact->email)) {
                $changes['email'] = $email;
            }
            if ($phone && ! $contact->phone && ($verified || ! SupportContact::admin()->where('phone', $phone)->exists())) {
                $changes['phone'] = $phone;
            } elseif ($phone && $phone !== $contact->phone) {
                // O celular de outro contato, sem identidade confirmada: fica só na conversa.
                $c = $this->conversationOf($v);
                if ($c) {
                    $c->update(['meta' => array_merge(is_array($c->meta) ? $c->meta : [], ['phone' => $phone])]);
                }
            }
            if (isset($input['customAttributes']) && is_array($input['customAttributes'])) {
                $changes['customAttributes'] = array_slice(array_merge(is_array($contact->customAttributes) ? $contact->customAttributes : [], $input['customAttributes']), 0, 50, true);
            }
            if ($verified && $identifier !== null && InboxSettings::of($inbox)['linkOrvyaUsers'] && $contact->userLink !== 'VERIFIED') {
                $user = User::admin()->where('id', $identifier)->where('isActive', true)->first(['id']);
                if ($user) {
                    $changes += ['userId' => $user->id, 'userLink' => 'WIDGET'];
                }
            }
            if ($changes) {
                $contact->update($changes + ['lastSeenAt' => Carbon::now()]);
            }

            return $v->refresh();
        });
    }

    /**
     * Junta o contato do visitante (`$from`) no contato confirmado (`$into`): conversas e visitantes passam para ele, e o
     * nome, o e-mail e os atributos que faltavam vêm do visitante.
     */
    private function merge(SupportContact $from, SupportContact $into): SupportContact
    {
        SupportConversation::admin()->where('contactId', $from->id)->update(['contactId' => $into->id]);
        SupportContactInbox::admin()->where('contactId', $from->id)->update(['contactId' => $into->id]);
        $identifier = $into->identifier ? null : $from->identifier;
        $keep = array_filter([
            'identifier' => $identifier,
            'name' => ! $into->name && $from->name ? $from->name : null,
            'nameSource' => ! $into->name && $from->name ? $from->nameSource : null,
            'email' => $into->email ?: $from->email,
            'customAttributes' => is_array($from->customAttributes) ? array_merge($from->customAttributes, is_array($into->customAttributes) ? $into->customAttributes : []) : null,
        ], static fn ($v) => $v !== null);
        $from->delete();
        if ($keep) {
            $into->update($keep);
        }

        return $into->refresh();
    }

    // ---------------------------------------------------------------- texto

    private static function page(?string $page): ?string
    {
        if (! is_string($page) || $page === '') {
            return null;
        }
        $path = parse_url($page, PHP_URL_PATH);
        $host = parse_url($page, PHP_URL_HOST);

        return is_string($path) ? mb_substr(($host ? $host : '').$path, 0, 300) : null;
    }

    private static function locale(?string $locale): ?string
    {
        return is_string($locale) && preg_match('/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/D', $locale) ? $locale : null;
    }
}
