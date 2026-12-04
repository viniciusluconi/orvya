<?php

namespace App\Modules\Support;

use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Jobs\JobsService;
use App\Core\Support\Phone;
use App\Models\AuditLog;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use App\Modules\Captain\CaptainReplyService;
use App\Modules\Support\Inbox\InboxSettings;
use App\Modules\Support\Inbox\SupportInboxesService;
use App\Modules\Support\Inbox\WebsiteChannel;
use App\Modules\Support\Inbox\WidgetEvents;
use App\Modules\Support\Outreach\OutreachService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Núcleo do atendimento, independente do canal: conversas, quem atende, ciclo do atendimento,
 * envio pela equipe e arquivos.
 *
 * - Quem atende (`mode`): AI (o atendimento automático, só com as respostas automáticas sem IA; a mensagem comum
 *   passa a conversa para a equipe) ou HUMAN (equipe; sem ninguém atribuído = "Aguardando a equipe"). O valor `AI`
 *   ficou do assistente de IA, removido em 12/2026. Responder assume a conversa. A equipe que ficou HUMAN_IDLE_HOURS
 *   sem responder devolve sozinha quando a pessoa escreve de novo (e a mensagem comum a põe de volta na fila, sem
 *   ninguém).
 * - Atendimento: abre quando a pessoa escreve, encerra (pela equipe ou pela nota) e reabre se ela escrever de novo. Cada troca vira um evento (SupportEvents) em Atividades e na linha do tempo.
 * - Mensagem livre só quando o canal deixa (no WhatsApp, a janela de 24 h); fora dela, ou para começar uma conversa,
 *   a equipe envia um modelo aprovado.
 */
class SupportConversationsService
{
    public const HUMAN_IDLE_HOURS = 24;

    public const RATING_TEXT = 'Seu atendimento foi encerrado. Como você avalia o atendimento do *Orvya*? Toque em *Dar nota* e escolha de 1 a 5.';

    public function __construct(
        private SupportChannels $channels,
        private SupportContactsService $contacts,
        private SupportRecorder $recorder,
        private SupportEvents $events,
        private SupportMedia $media,
        private JobsService $jobs,
    ) {}

    public function channel(SupportConversation $c): SupportChannel
    {
        return $this->channels->get($c->channel);
    }

    /** Conversa do canal com a chave (criação concorrente segura: índice único e leitura da linha que ficou). */
    public function conversation(string $channel, string $key, string $contactId): SupportConversation
    {
        $inbox = $channel === 'WHATSAPP' ? app(SupportInboxesService::class)->whatsapp()->id : null;
        $c = SupportConversation::upsertOne(['channel' => $channel, 'channelKey' => $key], array_filter(['contactId' => $contactId, 'mode' => 'AI', 'inboxId' => $inbox]), [], 'admin');
        if ($c->contactId !== $contactId) {
            $c->update(['contactId' => $contactId]);
        }

        return $c;
    }

    public function find(string $id): SupportConversation
    {
        return SupportConversation::admin()->where('id', $id)->first() ?? throw Errors::notFound('Conversa não encontrada.');
    }

    // ---------------------------------------------------------------- mensagem recebida

    /**
     * Mensagem recebida por um canal: contato, conversa, linha do tempo, janela e atendimento (abre um novo depois de
     * encerrado; a nota pedida é registrada mesmo depois do encerramento). A resposta automática e o aviso à equipe
     * saem pela fila (`support.answer`). Null quando o evento já tinha chegado.
     *
     * @param  array{phone?: string|null, bsuid?: string|null, waId?: string|null, username?: string|null, profileName?: string|null}  $identity
     * @param  array<string, mixed>  $message  colunas de SupportMessage (type, body, media, interactive, wamid…)
     */
    public function receive(string $channel, string $key, array $identity, array $message): ?SupportMessage
    {
        $contact = $this->contacts->resolve($identity);

        return $this->receiveIn($this->conversation($channel, $key, $contact->id), $message);
    }

    /**
     * A mesma entrada para a conversa que o canal já identificou: linha do tempo, nota, avisos automáticos (só nos
     * canais com modelos, que são os que enviam esses avisos), atendimento e a resposta pela fila.
     *
     * @param  array<string, mixed>  $message  colunas de SupportMessage (type, body, media, interactive, wamid…)
     */
    public function receiveIn(SupportConversation $c, array $message): ?SupportMessage
    {
        $m = $this->recorder->incoming($c, $message);
        if (! $m) {
            return null;
        }
        $c->refresh();
        if (SupportIntents::silent($m->type)) {
            return $m;
        }
        // Conversa adiada: a pessoa escreveu, ela volta para a fila na hora.
        app(SupportOrganizer::class)->wake($c);
        $replyId = is_array($m->interactive) && isset($m->interactive['id']) && is_string($m->interactive['id']) ? $m->interactive['id'] : null;
        $rating = $this->ratingFrom($c, $m, $replyId);
        if ($rating !== null) {
            $m->update(['intent' => 'rating']);
            $this->rate($c, $rating);
            $this->enqueueAnswer($m);

            return $m;
        }
        // Avisos automáticos: o botão do aviso (o envio é conferido na resposta) ou o pedido para parar de receber. Só
        // nos canais com modelos, que são os que enviam esses avisos.
        $notices = $this->channel($c) instanceof SupportTemplateChannel;
        $outreach = $notices ? SupportIntents::parseOutreach($replyId) : null;
        $optOut = $notices && ($outreach ? $outreach[1] === 'stop' : SupportIntents::optOutScope($m->body) !== null);
        $intent = match (true) {
            $optOut => 'optout',
            $outreach !== null && $outreach[1] === 'team' => 'handoff',
            $outreach !== null && in_array($outreach[1], ['email', 'paid', 'more'], true) => 'outreach',
            default => SupportIntents::isHandoff($m->body, $replyId) ? 'handoff' : 'text',
        };
        $m->update(['intent' => $intent]);
        if ($notices) {
            try {
                $service = app(OutreachService::class);
                $service->noteReply($c, $outreach ? $service->find($c, $outreach[0]) : null, $outreach[1] ?? ($optOut ? 'stop' : 'text'));
            } catch (Throwable $e) {
                Log::info('Atendimento: resposta ao aviso automático não registrada', ['message' => $m->id, 'error' => $e->getMessage()]);
            }
        }
        if ($c->closedAt || ! $c->openedAt) {
            $this->open($c);
        }
        // Equipe sem responder há HUMAN_IDLE_HOURS: a pessoa voltou a escrever, o atendimento automático volta.
        $last = $c->mode === 'HUMAN' ? $this->lastTeamActivity($c) : null;
        if ($last && $last->lt(Carbon::now()->subHours(self::HUMAN_IDLE_HOURS))) {
            $this->handBack($c, null, 'A equipe ficou '.self::HUMAN_IDLE_HOURS.' h sem responder');
        }
        $this->enqueueAnswer($m);

        return $m;
    }

    /**
     * Nota do atendimento: a linha da lista enviada nesta conversa (conferida pelo servidor: a resposta aponta para o
     * pedido de nota) ou o texto ("5", "nota 4"…) enquanto a nota estiver pedida.
     */
    private function ratingFrom(SupportConversation $c, SupportMessage $m, ?string $replyId): ?int
    {
        if ($replyId !== null && str_starts_with($replyId, SupportIntents::RATE_PREFIX)) {
            $asked = $c->ratingRequestedAt || ($m->contextWamid && SupportMessage::admin()->where('conversationId', $c->id)->where('wamid', $m->contextWamid)->where('action', 'rating_request')->exists());

            return $asked ? SupportIntents::parseRating(null, $replyId) : null;
        }

        return $c->ratingRequestedAt ? SupportIntents::parseRating($m->body) : null;
    }

    public function enqueueAnswer(SupportMessage $m): void
    {
        try {
            $this->jobs->enqueue('support.answer', ['messageId' => $m->id], ['jobId' => 'support-answer-'.$m->id, 'attempts' => 2, 'backoff' => ['type' => 'fixed', 'delay' => 30000]]);
        } catch (Throwable $e) {
            Log::warning('Atendimento: resposta não enfileirada', ['message' => $m->id, 'error' => $e->getMessage()]);
        }
    }

    // ---------------------------------------------------------------- quem atende

    public function takeOver(SupportConversation $c, User $by): SupportConversation
    {
        $c->update(['mode' => 'HUMAN', 'assignedToId' => $by->id]);
        $this->events->log($c, 'support.takeover');

        return $c;
    }

    /** Devolve para o atendimento automático (as respostas automáticas sem IA). */
    public function handBack(SupportConversation $c, ?User $by = null, ?string $why = null): SupportConversation
    {
        $c->update(['mode' => 'AI', 'assignedToId' => null, 'handoffReason' => null, 'handoffAt' => null]);
        $this->events->log($c, 'support.handback', $why ? ['motivo' => $why] : []);

        return $c;
    }

    /** Passa a conversa para a equipe, sem ninguém atribuído ("Aguardando a equipe"). False: já estava com a equipe. */
    public function handoff(SupportConversation $c, string $why): bool
    {
        if ($c->mode === 'HUMAN') {
            return false;
        }
        $c->update(['mode' => 'HUMAN', 'assignedToId' => null, 'handoffReason' => mb_substr($why, 0, 200), 'handoffAt' => Carbon::now()]);
        $this->events->log($c, 'support.handoff', ['motivo' => mb_substr($why, 0, 200)]);

        return true;
    }

    // ---------------------------------------------------------------- ciclo do atendimento

    /** Novo atendimento (primeira mensagem ou depois de encerrado): sem pedido de nota. */
    public function open(SupportConversation $c): void
    {
        $closed = $c->closedAt;
        $c->update(['openedAt' => Carbon::now(), 'ratingRequestedAt' => null, 'closedAt' => null]);
        if ($closed) {
            $this->events->log($c, 'support.reopened', ['horas' => (int) floor($closed->diffInMinutes(Carbon::now()) / 60)]);
        }
    }

    public function requestRating(SupportConversation $c): void
    {
        $c->update(['ratingRequestedAt' => Carbon::now()]);
    }

    public function rate(SupportConversation $c, int $rating, ?string $comment = null): void
    {
        $rating = max(1, min(5, $rating));
        $comment = $comment !== null && trim($comment) !== '' ? mb_substr(trim($comment), 0, 300) : null;
        $c->update(['rating' => $rating, 'ratingComment' => $comment, 'ratingRequestedAt' => null]);
        $this->events->log($c, 'support.rating', array_filter(['nota' => $rating, 'comentario' => $comment]));
        $this->close($c, 'nota');
    }

    /** Encerra o atendimento; `semEquipe` quando ninguém da equipe assumiu durante ele (resolvido sem a equipe). */
    public function close(SupportConversation $c, string $reason): void
    {
        if ($c->closedAt) {
            return;
        }
        $teamJoined = AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('entityId', $c->id)->whereIn('action', ['support.takeover', 'support.handoff'])
            ->where('createdAt', '>=', $c->openedAt ?? $c->createdAt)->exists();
        $c->update(['closedAt' => Carbon::now()]);
        $this->events->log($c, 'support.closed', ['motivo' => $reason, 'semEquipe' => ! $teamJoined]);
        if ($c->channel === WebsiteChannel::KEY) {
            WidgetEvents::publish($c, 'conversation.updated', ['status' => 'resolved']);
        }
        // Captain com "aprender com as conversas": FAQs pendentes a partir da conversa encerrada.
        app(CaptainReplyService::class)->conversationClosed($c);
    }

    /**
     * A equipe encerra o atendimento: a conversa volta para o atendimento automático e, com a janela aberta, a pessoa
     * recebe a lista de 1 a 5 para dar a nota (só no canal com botões).
     */
    public function closeByTeam(SupportConversation $c, User $by): SupportConversation
    {
        if ($c->closedAt) {
            throw Errors::rule('SUPPORT_ALREADY_CLOSED', 'Este atendimento já está encerrado.');
        }
        $this->close($c, 'equipe');
        $c->update(['mode' => 'AI', 'assignedToId' => null, 'handoffReason' => null, 'handoffAt' => null]);
        $this->requestRatingIfEnabled($c, $by);

        return $c->refresh();
    }

    /**
     * Pede a nota de 1 a 5 quando o canal tem botões e deixa enviar (no WhatsApp, a janela aberta; no widget, a
     * avaliação ligada na caixa).
     */
    public function requestRatingIfEnabled(SupportConversation $c, ?User $by): void
    {
        $channel = $this->channel($c);
        if (! $channel->ready() || $channel->replyBlocked($c) || ! $channel->capabilities()['buttons']) {
            return;
        }
        if ($channel instanceof WebsiteChannel && ! (($inbox = WebsiteChannel::inbox($c)) && InboxSettings::of($inbox)['csat'])) {
            return;
        }
        $text = $channel instanceof WebsiteChannel ? 'Sua conversa foi encerrada. Como você avalia o atendimento?' : self::RATING_TEXT;
        $m = $channel->sendInteractive($c, $channel->format($text), ['type' => 'list', 'button' => 'Dar nota', 'sections' => [['title' => 'Nota do atendimento', 'rows' => SupportIntents::ratingRows()]]], ['author' => 'SYSTEM', 'senderId' => $by?->id, 'action' => 'rating_request']);
        if ($m->status !== 'failed') {
            $this->requestRating($c);
        }
    }

    /** Último sinal da equipe na conversa: mensagem enviada, quando alguém assumiu ou quando a conversa passou para ela. */
    public function lastTeamActivity(SupportConversation $c): ?Carbon
    {
        $sent = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->where('author', 'TEAM')->max('createdAt');
        $took = AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('entityId', $c->id)->whereIn('action', ['support.takeover', 'support.handoff'])->max('createdAt');
        $dates = array_values(array_filter([$sent, $took]));

        return $dates ? collect($dates)->map(static fn ($d) => Carbon::parse($d))->max() : null;
    }

    // ---------------------------------------------------------------- envio pela equipe

    /**
     * Antes de a equipe enviar: canal pronto, mensagem livre permitida (janela) e a conversa com quem escreve (com o
     * atendimento automático, ele deixa de responder nesta conversa). O aviso agrupado à equipe recomeça.
     */
    private function claim(SupportConversation $c, User $by, bool $free = true): SupportChannel
    {
        $channel = $this->channel($c);
        if (! $channel->ready()) {
            throw Errors::rule('SUPPORT_CHANNEL_OFF', (string) $channel->unavailableReason());
        }
        if ($free && ($why = $channel->replyBlocked($c))) {
            throw Errors::rule('SUPPORT_REPLY_BLOCKED', $why);
        }
        if ($c->mode !== 'HUMAN' || $c->assignedToId !== $by->id) {
            $this->takeOver($c, $by);
        }
        if ($c->teamNotifiedAt) {
            $c->update(['teamNotifiedAt' => null]);
        }

        return $channel;
    }

    public function send(SupportConversation $c, User $by, string $text): SupportMessage
    {
        $text = trim($text);
        if ($text === '') {
            throw Errors::field('text', 'Escreva a mensagem.');
        }
        // O limite do canal recusa antes de assumir, em vez de cortar a mensagem.
        $max = (int) $this->channel($c)->capabilities()['maxText'];
        if (mb_strlen($text) > $max) {
            throw Errors::field('text', 'A mensagem passa de '.number_format($max, 0, ',', '.').' caracteres.');
        }
        $channel = $this->claim($c, $by);
        $m = $channel->sendText($c, $channel->format($text), ['author' => 'TEAM', 'senderId' => $by->id, 'action' => 'chat_reply']);

        return $m->status === 'failed' ? throw Errors::rule('SUPPORT_SEND_FAILED', $m->error ?: 'A Meta não aceitou a mensagem. Tente de novo.') : $m;
    }

    /** Arquivo da equipe (imagem, vídeo, áudio ou documento) com a legenda; o áudio não leva legenda. */
    public function sendMedia(SupportConversation $c, User $by, UploadFile $file, ?string $caption = null): SupportMessage
    {
        if (! $this->channel($c)->capabilities()['media']) {
            throw Errors::rule('SUPPORT_MEDIA_UNAVAILABLE', 'Este canal só aceita texto: o arquivo não foi enviado.');
        }
        [$type, $mime] = SupportMedia::detect($file->buffer, $file->originalname) ?? throw Errors::field('file', 'Formato que o WhatsApp não aceita. Envie JPG, PNG ou WEBP (imagem), MP4 ou 3GP (vídeo), MP3, M4A, OGG, AAC ou AMR (áudio), ou PDF, Word, Excel, PowerPoint ou TXT (documento).');
        $max = SupportMedia::TYPES[$type]['max'];
        if ($file->size > $max * 1024 * 1024) {
            throw Errors::field('file', SupportMedia::TYPES[$type]['label']." de até {$max} MB: o arquivo é maior.");
        }
        $channel = $this->claim($c, $by);
        $caption = $type === 'audio' ? null : (trim((string) $caption) !== '' ? mb_substr(trim((string) $caption), 0, 1024) : null);
        $m = $channel->sendMedia($c, ['type' => $type, 'mime' => $mime, 'name' => SupportMedia::fileName($file->originalname, $mime), 'size' => $file->size, 'contents' => $file->buffer], $caption, ['author' => 'TEAM', 'senderId' => $by->id, 'action' => 'chat_reply']);

        return $m->status === 'failed' ? throw Errors::rule('SUPPORT_SEND_FAILED', $m->error ?: 'A Meta não aceitou o arquivo. Tente de novo.') : $m;
    }

    /** @return list<array<string, mixed>> modelos que a equipe pode enviar nesta conversa */
    public function templates(SupportConversation $c, User $by): array
    {
        $channel = $this->channel($c);

        return $channel instanceof SupportTemplateChannel ? $channel->templatesFor($c, $by) : [];
    }

    /**
     * Modelo aprovado com os valores digitados: começa a conversa com um número ou contato e retoma depois da janela.
     * Quem envia assume a conversa.
     *
     * @param  array<string, string>  $values
     */
    public function sendTemplate(SupportConversation $c, User $by, string $templateId, array $values): SupportMessage
    {
        $channel = $this->channel($c);
        if (! $channel instanceof SupportTemplateChannel) {
            throw Errors::rule('SUPPORT_TEMPLATES_UNAVAILABLE', 'Este canal não tem modelos de mensagem.');
        }
        $channel->checkTemplate($c, $templateId, $values);
        $this->claim($c, $by, false);
        $m = $channel->sendTemplate($c, $templateId, $values, ['author' => 'TEAM', 'senderId' => $by->id, 'action' => 'chat_template']);

        return $m->status === 'failed' ? throw Errors::rule('SUPPORT_SEND_FAILED', $m->error ?: 'A Meta não aceitou o modelo. Tente de novo.') : $m;
    }

    /** "Digitando…" para a pessoa enquanto a equipe escreve, e ✓✓ azuis ao abrir a conversa. Nunca lança. */
    public function markRead(SupportConversation $c, bool $typing = false): void
    {
        try {
            $this->channel($c)->markRead($c, $typing);
        } catch (Throwable $e) {
            Log::info('Atendimento: não foi possível marcar como lida', ['conversation' => $c->id, 'error' => $e->getMessage()]);
        }
    }

    // ---------------------------------------------------------------- contatos

    /** Conversa com um número da agenda ou digitado (sem mensagens, é só o contato); com o nome, salva o contato. */
    public function start(string $number, ?string $name = null): SupportConversation
    {
        $e164 = Phone::e164($number) ?? throw Errors::field('phone', 'Informe um celular válido com DDD (fora do Brasil, comece com + e o código do país).');
        // Nova conversa por número: sempre pelo WhatsApp (o widget só começa quando o visitante escreve).
        $channel = $this->channels->get('WHATSAPP');
        $key = $channel->keyFor($e164) ?? throw Errors::field('phone', 'Número inválido para o WhatsApp.');
        $contact = $this->contacts->resolve(['phone' => $e164]);
        $c = $this->conversation($channel->key(), $key, $contact->id);
        if (trim((string) $name) !== '') {
            $this->saveContact($c, $name);
        }

        return $c->refresh();
    }

    /** Nome completo salvo pela equipe (vale sobre os cadastros); vazio volta ao nome do cadastro. */
    public function saveContact(SupportConversation $c, ?string $name): SupportConversation
    {
        $contact = $c->contact()->first() ?? throw Errors::notFound('Contato não encontrado.');
        if ($this->contacts->saveName($contact, $name)) {
            $this->events->log($c, 'support.contact', ['nome' => $contact->nameSource === 'MANUAL' ? $contact->name : null]);
        }

        return $c;
    }

    // ---------------------------------------------------------------- arquivos

    /**
     * Arquivo de uma mensagem da conversa: a cópia cifrada (o recebido que ainda não veio do provedor é baixado agora).
     *
     * @return array{0: string, 1: string, 2: string} conteúdo, formato e nome
     */
    public function file(SupportConversation $c, string $messageId): array
    {
        $m = SupportMessage::admin()->where('conversationId', $c->id)->where('id', $messageId)->first() ?? throw Errors::notFound('Arquivo não encontrado.');
        $media = $m->direction === 'IN' ? $this->channel($c)->fetchMedia($m) : (is_array($m->media) ? $m->media : []);
        $key = $media['storageKey'] ?? null;
        if (! is_string($key) || $key === '') {
            throw Errors::notFound(is_string($media['error'] ?? null) ? $media['error'] : 'Arquivo indisponível.');
        }
        $mime = strtolower(trim(explode(';', (string) ($media['mime'] ?? ''))[0])) ?: 'application/octet-stream';
        $name = is_string($media['name'] ?? null) && $media['name'] !== '' ? $media['name'] : (SupportMedia::TYPES[$media['type'] ?? '']['label'] ?? 'Arquivo').'.'.SupportMedia::extension($mime);
        try {
            return [$this->media->get($key), $mime, $name];
        } catch (Throwable) {
            throw Errors::notFound('A cópia do arquivo não está disponível.');
        }
    }
}
