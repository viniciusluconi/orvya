<?php

namespace App\Modules\Support;

use App\Core\Database\Db;
use App\Core\Support\Phone;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\SupportContactInbox;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\SupportNote;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;

/**
 * O que as telas do Atendimento leem: a lista de conversas (busca por nome, celular, e-mail ou escritório, sem
 * filtros), os contadores do menu, o cabeçalho da conversa e a linha do tempo (mensagens e eventos em ordem, com
 * `before` e `after` pelo `seq` das mensagens: o id cuid não é sequencial).
 */
class SupportTimelineService
{
    public const PAGE = 60;

    public const STATUS_LABELS = ['queued' => 'Na fila', 'accepted' => 'Aceita pela Meta', 'sent' => 'Enviada', 'delivered' => 'Entregue', 'read' => 'Lida', 'failed' => 'Falhou', 'received' => 'Recebida'];

    public const INTENT_LABELS = ['handoff' => 'Pediu a equipe', 'rating' => 'Nota do atendimento'];

    /**
     * Mensagem recebida que o canal não repassa (no WhatsApp, `unsupported.type`): o que ela era, para a equipe saber
     * do que se trata sem ver o conteúdo.
     */
    public const UNSUPPORTED_LABELS = [
        'interactive' => 'Mensagem com botões', 'button' => 'Mensagem com botões', 'list' => 'Mensagem com lista de opções', 'hsm' => 'Mensagem de modelo de empresa',
        'edit' => 'Mensagem editada', 'poll_creation' => 'Enquete', 'poll_update' => 'Voto em enquete', 'reaction' => 'Reação', 'gif' => 'GIF', 'image' => 'Imagem',
        'location' => 'Localização', 'media_placeholder' => 'Arquivo', 'group_invite' => 'Convite para grupo', 'order' => 'Pedido', 'product' => 'Produto',
        'pin' => 'Mensagem fixada', 'keep_in_chat' => 'Mensagem mantida na conversa', 'link_preview' => 'Link com prévia',
    ];

    /** @var array<string, array<string, mixed>|null> botões dos modelos já consultados nesta leitura (nome|idioma) */
    private array $templateCache = [];

    public function __construct(private SupportChannels $channels) {}

    // ---------------------------------------------------------------- lista

    /**
     * Lista com os filtros do Chatwoot: `filter` (all, waiting = aguardando a equipe, mine = minhas, snoozed = adiadas),
     * `label` (uma etiqueta) e `inbox` (uma caixa de entrada: o WhatsApp ou um widget). Fora de "Adiadas", as conversas adiadas não aparecem em "Aguardando" e "Minhas".
     *
     * @return array{conversations: list<array<string, mixed>>, more: bool, counts: array<string, int>}
     */
    public function listing(User $me, string $search = '', int $limit = 40, string $filter = 'all', ?string $label = null, ?string $inbox = null): array
    {
        // Conversa sem mensagens é só um contato da agenda (Nova conversa).
        $q = SupportConversation::admin()->with(['contact', 'inbox'])->whereNotNull('lastMessageAt');
        if ($inbox !== null && $inbox !== '') {
            $q->where('inboxId', $inbox);
        }
        $now = Carbon::now();
        $awake = static fn ($w) => $w->whereNull('snoozedUntil')->orWhere('snoozedUntil', '<=', $now);
        match ($filter) {
            'waiting' => $q->where('mode', 'HUMAN')->whereNull('assignedToId')->where($awake),
            'mine' => $q->where('mode', 'HUMAN')->where('assignedToId', $me->id)->where($awake),
            'snoozed' => $q->where('snoozedUntil', '>', $now),
            default => null,
        };
        if ($label !== null && $label !== '') {
            $q->whereExists(static fn ($e) => $e->selectRaw('1')->from('SupportConversationLabel')->whereColumn('SupportConversationLabel.conversationId', 'SupportConversation.id')->where('SupportConversationLabel.labelId', $label));
        }
        if (($search = trim($search)) !== '') {
            $digits = (string) preg_replace('/\D+/', '', $search);
            $like = '%'.Db::likeEscape($search).'%';
            $q->where(static function ($w) use ($like, $digits) {
                $w->whereHas('contact', static function ($c) use ($like, $digits) {
                    $c->where('name', 'ilike', $like)->orWhere('profileName', 'ilike', $like)->orWhere('email', 'ilike', $like)->orWhere('username', 'ilike', $like);
                    if (strlen($digits) >= 4) {
                        $c->orWhere('phone', 'like', '%'.$digits.'%');
                    }
                })
                    ->orWhereRaw('EXISTS (SELECT 1 FROM "SupportContact" sc JOIN "User" u ON u."id" = sc."userId" WHERE sc."id" = "SupportConversation"."contactId" AND (u."name" ILIKE ? OR u."email" ILIKE ?))', [$like, $like])
                    ->orWhereRaw('EXISTS (SELECT 1 FROM "SupportContact" sc JOIN "Membership" m ON m."userId" = sc."userId" AND m."status" = \'ACTIVE\' JOIN "Tenant" t ON t."id" = m."tenantId" AND t."deletedAt" IS NULL WHERE sc."id" = "SupportConversation"."contactId" AND t."name" ILIKE ?)', [$like]);
            });
        }
        $rows = $q->orderByDesc('lastMessageAt')->orderByDesc('id')->limit($limit + 1)->get();
        $page = $rows->take($limit);
        $context = $this->context($page);

        return ['conversations' => $page->map(fn (SupportConversation $c) => $this->row($c, $context))->values()->all(), 'more' => $rows->count() > $limit, 'counts' => $this->counts($me)];
    }

    /**
     * Contadores do menu e da lista. `attention` é o que o item do menu mostra: as conversas aguardando a equipe e as
     * que têm mensagem não lida.
     *
     * @return array{waiting: int, mine: int, unread: int, attention: int, snoozed: int}
     */
    public function counts(User $me): array
    {
        // Adiada até uma hora que ainda não chegou fica fora da fila e do contador do menu.
        $now = Carbon::now();
        $base = static fn () => SupportConversation::admin()->whereNotNull('lastMessageAt')->where(static fn ($w) => $w->whereNull('snoozedUntil')->orWhere('snoozedUntil', '<=', $now));
        $waiting = $base()->where('mode', 'HUMAN')->whereNull('assignedToId')->count();
        $unread = $base()->where('unread', '>', 0)->count();

        return [
            'waiting' => $waiting,
            'mine' => $base()->where('mode', 'HUMAN')->where('assignedToId', $me->id)->count(),
            'unread' => $unread,
            'attention' => $base()->where(static fn ($q) => $q->where('unread', '>', 0)->orWhere(static fn ($w) => $w->where('mode', 'HUMAN')->whereNull('assignedToId')))->count(),
            'snoozed' => SupportConversation::admin()->whereNotNull('lastMessageAt')->where('snoozedUntil', '>', $now)->count(),
        ];
    }

    /**
     * Usuários ligados aos contatos, os escritórios de cada um e os nomes de quem atende, de uma vez para a página.
     *
     * @param  Collection<int, SupportConversation>  $conversations
     * @return array{users: Collection<string, User>, memberships: Collection<string, Collection<int, Membership>>, assignees: Collection<string, User>, labels: Collection<string, list<array{id: string, name: string, color: string}>>}
     */
    private function context(Collection $conversations): array
    {
        $userIds = $conversations->map(static fn (SupportConversation $c) => $c->contact?->userId)->filter()->unique()->values()->all();
        $users = $userIds ? User::admin()->whereIn('id', $userIds)->get(['id', 'name', 'email', 'phoneVerifiedAt', 'isActive', 'platformRole'])->keyBy('id') : collect();
        $memberships = $userIds ? Membership::admin()->whereIn('userId', $userIds)->where('status', 'ACTIVE')
            ->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))->with('tenant:id,name,status')->get()->groupBy('userId') : collect();
        $assigneeIds = $conversations->pluck('assignedToId')->filter()->unique()->values()->all();
        $assignees = $assigneeIds ? User::admin()->whereIn('id', $assigneeIds)->get(['id', 'name'])->keyBy('id') : collect();
        $labels = app(SupportOrganizer::class)->labelsFor($conversations->pluck('id')->all());

        return compact('users', 'memberships', 'assignees', 'labels');
    }

    /**
     * @param  array{users: Collection<string, User>, memberships: Collection<string, Collection<int, Membership>>, assignees: Collection<string, User>, labels: Collection<string, list<array{id: string, name: string, color: string}>>}  $context
     * @return array<string, mixed> linha da lista de conversas
     */
    public function row(SupportConversation $c, array $context): array
    {
        $contact = $c->contact;
        $user = $contact?->userId ? ($context['users'][$contact->userId] ?? null) : null;
        $memberships = $user ? ($context['memberships'][$user->id] ?? collect()) : collect();
        $assignee = $c->assignedToId ? ($context['assignees'][$c->assignedToId] ?? null) : null;
        $office = $memberships->where('isCustomerPortal', false)->map(static fn ($m) => $m->tenant?->name)->filter()->values()->all();
        $portal = $memberships->where('isCustomerPortal', true)->map(static fn ($m) => $m->tenant?->name)->filter()->values()->all();
        $capabilities = $this->capabilities($c);

        return [
            'id' => $c->id,
            'channel' => $c->channel,
            'inbox' => $c->inbox ? ['id' => $c->inbox->id, 'name' => $c->inbox->name, 'channel' => $c->inbox->channel] : null,
            'contactTyping' => (bool) $c->contactTypingUntil?->isFuture(),
            'title' => $contact ? SupportContactsService::title($contact, $user) : 'Contato',
            'phone' => $contact?->phone ? Phone::formatE164($contact->phone) : null,
            'username' => $contact?->username,
            'email' => $contact?->email,
            'preview' => $c->lastPreview,
            'direction' => $c->lastDirection,
            'lastMessageAt' => $c->lastMessageAt,
            'unread' => (int) $c->unread,
            'mode' => $c->mode,
            'waiting' => $c->mode === 'HUMAN' && ! $c->assignedToId,
            'assignee' => $assignee ? ['id' => $assignee->id, 'name' => $assignee->name] : null,
            'windowOpen' => $this->windowOpen($c, $capabilities['windowHours'] ?? null),
            'tenants' => $office,
            // Quem é só cliente do portal de um escritório aparece como tal (é cliente do escritório, não do Orvya).
            'portal' => $office ? [] : $portal,
            'rating' => $c->rating,
            'closed' => (bool) $c->closedAt,
            'hasInbound' => (bool) $c->lastInboundAt,
            'labels' => $context['labels'][$c->id] ?? [],
            'snoozedUntil' => SupportOrganizer::snoozed($c) ? $c->snoozedUntil : null,
        ];
    }

    /** @return array<string, mixed>|null o que o canal da conversa sabe fazer (null: canal não registrado) */
    private function capabilities(SupportConversation $c): ?array
    {
        return $this->channels->has($c->channel) ? $this->channels->get($c->channel)->capabilities() : null;
    }

    private function windowOpen(SupportConversation $c, ?int $hours): bool
    {
        return $hours === null ? true : (bool) $c->lastInboundAt?->copy()->addHours($hours)->isFuture();
    }

    // ---------------------------------------------------------------- cabeçalho

    /** @return array<string, mixed> cabeçalho da conversa aberta: contato, usuário e escritórios, quem atende e o canal */
    public function detail(SupportConversation $c): array
    {
        $c->loadMissing(['contact', 'inbox']);
        $context = $this->context(collect([$c]));
        $contact = $c->contact;
        $user = $contact?->userId ? ($context['users'][$contact->userId] ?? null) : null;
        $channel = $this->channels->get($c->channel);
        $hours = $channel->capabilities()['windowHours'];
        $memberships = $user ? ($context['memberships'][$user->id] ?? collect()) : collect();

        return $this->row($c, $context) + [
            'contact' => $contact ? [
                'id' => $contact->id,
                'name' => $contact->name,
                'nameSource' => $contact->nameSource,
                'saved' => $contact->nameSource === 'MANUAL' ? $contact->name : null,
                'profileName' => $contact->profileName && $contact->profileName !== SupportContactsService::title($contact, $user) ? $contact->profileName : null,
                'number' => $contact->phone,
                'phone' => $contact->phone ? Phone::formatE164($contact->phone) : null,
                'bsuid' => $contact->bsuid,
                'username' => $contact->username,
                'email' => $contact->email,
            ] : null,
            'user' => $user ? [
                'id' => $user->id, 'name' => $user->name, 'email' => $user->email, 'active' => (bool) $user->isActive,
                'phoneVerified' => (bool) $user->phoneVerifiedAt, 'link' => $contact?->userLink,
                'tenants' => $memberships->map(static fn (Membership $m) => ['id' => $m->tenantId, 'name' => $m->tenant?->name, 'status' => $m->tenant?->status, 'profile' => $m->profile, 'isAdmin' => (bool) $m->isAdmin, 'portal' => (bool) $m->isCustomerPortal])->values()->all(),
            ] : null,
            'windowEndsAt' => $hours !== null && $c->lastInboundAt ? $c->lastInboundAt->copy()->addHours($hours) : null,
            'handoffReason' => $c->mode === 'HUMAN' ? $c->handoffReason : null,
            'handoffAt' => $c->mode === 'HUMAN' ? $c->handoffAt : null,
            'openedAt' => $c->openedAt,
            'closedAt' => $c->closedAt,
            'awaitingRating' => (bool) $c->ratingRequestedAt,
            'ratingComment' => $c->ratingComment,
            'channelReady' => $channel->ready(),
            'channelReason' => $channel->unavailableReason(),
            'replyBlocked' => $channel->replyBlocked($c),
            'capabilities' => $channel->capabilities(),
            // Widget: página de início, idioma, o celular informado (quando é de outro contato) e os atributos do site.
            'widget' => $c->channel === 'WEBSITE' ? [
                'page' => is_array($c->meta) ? ($c->meta['page'] ?? null) : null,
                'locale' => is_array($c->meta) ? ($c->meta['locale'] ?? null) : null,
                'phone' => is_array($c->meta) && isset($c->meta['phone']) ? Phone::formatE164((string) $c->meta['phone']) : null,
                'identifier' => $contact?->identifier,
                'verified' => (bool) ($contact && SupportContactInbox::admin()->where('contactId', $contact->id)->where('inboxId', $c->inboxId)->where('hmacVerified', true)->exists()),
                'customAttributes' => $contact && is_array($contact->customAttributes) ? $contact->customAttributes : (object) [],
                'seenAt' => $c->contactSeenAt,
            ] : null,
        ];
    }

    // ---------------------------------------------------------------- linha do tempo

    /**
     * Itens da conversa em ordem: mensagens enviadas, recebidas e eventos. Sem cursor, os últimos PAGE; `before`, os
     * anteriores a esse `seq`; `after`, só o que é novo (mensagens depois desse `seq` e eventos desde a hora dela). Com
     * `after` e `since`, `updates` traz as mensagens já mostradas que mudaram desde então (✓✓ de entrega e leitura,
     * falha, arquivo recebido que terminou de baixar), para a tela trocar pela chave.
     *
     * @return array{items: list<array<string, mixed>>, hasMore: bool, updates?: list<array<string, mixed>>}
     */
    public function items(SupportConversation $c, ?string $before = null, ?string $after = null, ?string $since = null): array
    {
        $messages = SupportMessage::admin()->where('conversationId', $c->id);
        $events = AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('entityId', $c->id)->whereIn('action', SupportEvents::ACTIONS);
        // Notas internas entram como os eventos: pela hora, com o mesmo corte das mensagens.
        $notes = SupportNote::admin()->where('conversationId', $c->id);
        $more = false;
        if ($after !== null && ctype_digit($after)) {
            $boundary = SupportMessage::admin()->where('conversationId', $c->id)->where('seq', $after)->value('createdAt');
            $list = $messages->where('seq', '>', $after)->orderBy('seq')->limit(500)->get();
            if ($boundary) {
                $events->where('createdAt', '>=', $boundary);
                $notes->where('createdAt', '>=', $boundary);
            }
            $log = $events->orderBy('createdAt')->limit(500)->get();
            $noteList = $notes->orderBy('createdAt')->limit(500)->get();
        } else {
            if ($before !== null && ctype_digit($before)) {
                $boundary = SupportMessage::admin()->where('conversationId', $c->id)->where('seq', $before)->value('createdAt');
                $messages->where('seq', '<', $before);
                if ($boundary) {
                    $events->where('createdAt', '<', $boundary);
                    $notes->where('createdAt', '<', $boundary);
                }
            }
            $list = $messages->orderByDesc('seq')->limit(self::PAGE + 1)->get();
            $more = $list->count() > self::PAGE;
            $list = $list->take(self::PAGE)->reverse()->values();
            if ($more && ($oldest = $list->first())) {
                $events->where('createdAt', '>=', $oldest->createdAt);
                $notes->where('createdAt', '>=', $oldest->createdAt);
            }
            $log = $events->orderByDesc('createdAt')->limit(500)->get();
            $noteList = $notes->orderByDesc('createdAt')->limit(500)->get();
        }
        $mentioned = $noteList->flatMap(static fn (SupportNote $n) => is_array($n->mentions) ? $n->mentions : []);
        $senders = $list->pluck('senderId')->merge($log->pluck('actorId'))->merge($noteList->pluck('authorId'))->merge($mentioned)->filter()->unique()->values()->all();
        $names = $senders ? User::admin()->whereIn('id', $senders)->pluck('name', 'id') : collect();
        $items = $list->map(fn (SupportMessage $m) => $this->messageItem($c, $m, $names))
            ->concat($log->map(static fn (AuditLog $l) => [
                'key' => 'ev-'.$l->id, 'kind' => 'event', 'at' => $l->createdAt, 'order' => 2, 'seq' => '0', 'action' => $l->action,
                'text' => SupportEvents::text($l, $l->actorId ? ($names[$l->actorId] ?? null) : null),
            ]))
            ->concat($noteList->map(static fn (SupportNote $n) => [
                'key' => 'n-'.$n->id, 'kind' => 'note', 'at' => $n->createdAt, 'order' => 3, 'seq' => '0', 'text' => $n->body,
                'label' => $n->authorId ? ($names[$n->authorId] ?? 'Equipe') : 'Equipe',
                'mentions' => array_values(array_filter(array_map(static fn ($id) => is_string($id) ? ($names[$id] ?? null) : null, is_array($n->mentions) ? $n->mentions : []))),
            ]))
            ->sortBy([static fn ($a, $b) => $a['at']->getTimestampMs() <=> $b['at']->getTimestampMs(), static fn ($a, $b) => $a['order'] <=> $b['order'], static fn ($a, $b) => (int) $a['seq'] <=> (int) $b['seq']])
            ->values()
            ->map(static fn ($i) => array_diff_key($i, ['order' => true]));

        $result = ['items' => $items->all(), 'hasMore' => $more];
        if ($after !== null && ctype_digit($after) && $since !== null) {
            $changed = SupportMessage::admin()->where('conversationId', $c->id)->where('seq', '<=', $after)
                ->where('updatedAt', '>=', Carbon::parse($since))->orderBy('seq')->limit(200)->get();
            $names = $changed->pluck('senderId')->filter()->unique()->values()->all();
            $names = $names ? User::admin()->whereIn('id', $names)->pluck('name', 'id') : collect();
            $result['updates'] = $changed->map(fn (SupportMessage $m) => array_diff_key($this->messageItem($c, $m, $names), ['order' => true]))->values()->all();
        }

        return $result;
    }

    /**
     * @param  Collection<string, string>  $names
     * @return array<string, mixed>
     */
    private function messageItem(SupportConversation $c, SupportMessage $m, Collection $names): array
    {
        $base = ['key' => 'm-'.$m->id, 'id' => $m->id, 'seq' => (string) $m->seq, 'at' => $m->createdAt, 'type' => $m->type, 'typeLabel' => SupportMedia::TYPE_LABELS[$m->type] ?? null, 'text' => $m->body, 'media' => $this->mediaItem($c, $m), 'reactions' => SupportReactions::of($m)];
        $interactive = is_array($m->interactive) ? $m->interactive : null;
        if ($m->direction === 'IN') {
            return $base + [
                'kind' => 'in',
                'order' => 0,
                'interactive' => $interactive && (isset($interactive['id']) || isset($interactive['title'])) ? ['id' => $interactive['id'] ?? null, 'title' => $interactive['title'] ?? null] : null,
                'unsupported' => $m->type === 'unsupported' ? self::unsupported($interactive) : null,
                'intent' => self::INTENT_LABELS[$m->intent ?? ''] ?? null,
            ];
        }
        if ($m->type === 'template' && ($interactive['type'] ?? null) !== 'template' && $m->templateName) {
            $interactive = $this->templateExtras($c, $m->templateName, $m->templateLanguage);
        }
        $label = match ($m->author) {
            'TEAM' => $m->senderId ? ($names[$m->senderId] ?? 'Equipe') : 'Equipe',
            'AI' => 'IA', // mensagens antigas do assistente de IA, removido em 12/2026
            default => $m->action === 'rating_request' ? 'Pedido de nota' : 'Resposta automática',
        };

        return $base + [
            'kind' => 'out',
            'order' => 1, // no mesmo instante: recebida, enviada e evento
            'author' => $m->author,
            'label' => $label,
            'template' => $m->templateName,
            'interactive' => $interactive ? array_filter(['type' => $interactive['type'] ?? null, 'buttons' => $interactive['buttons'] ?? null, 'button' => $interactive['button'] ?? null, 'rows' => $interactive['rows'] ?? null, 'media' => $interactive['media'] ?? null, 'footer' => $interactive['footer'] ?? null], static fn ($v) => $v !== null) : null,
            'status' => $m->status,
            'statusLabel' => self::STATUS_LABELS[$m->status ?? ''] ?? $m->status,
            'error' => $m->error,
            'pricing' => $m->pricingCategory || $m->billable !== null ? ['category' => $m->pricingCategory, 'billable' => $m->billable] : null,
        ];
    }

    /**
     * O que se sabe da mensagem não suportada: o tipo informado pelo canal e a explicação de por que o conteúdo não
     * aparece.
     *
     * @param  array<string, mixed>|null  $info  `interactive` gravado (unsupported e code)
     * @return array{label: string, text: string}
     */
    private static function unsupported(?array $info): array
    {
        $kind = is_string($info['unsupported'] ?? null) ? $info['unsupported'] : '';
        if (($info['code'] ?? null) === '131060') {
            return ['label' => 'Mensagem indisponível', 'text' => 'O WhatsApp ainda não liberou esta mensagem para o Atendimento. Peça para a pessoa enviar de novo.'];
        }
        $label = self::UNSUPPORTED_LABELS[$kind] ?? SupportMedia::TYPE_LABELS['unsupported'];
        $business = in_array($kind, ['interactive', 'button', 'list', 'hsm'], true);

        return ['label' => $label, 'text' => $business
            ? 'Mensagem de modelo ou com botões enviada por outra conta comercial. O WhatsApp não repassa o texto, os botões nem os links desse tipo de mensagem ao Atendimento.'
            : 'O WhatsApp não repassa o conteúdo deste tipo de mensagem ao Atendimento.'];
    }

    /** @return array<string, mixed>|null cabeçalho, rodapé e botões do modelo de uma mensagem gravada sem eles */
    private function templateExtras(SupportConversation $c, string $name, ?string $language): ?array
    {
        $key = $c->channel.'|'.$name.'|'.$language;
        if (! array_key_exists($key, $this->templateCache)) {
            $channel = $this->channels->has($c->channel) ? $this->channels->get($c->channel) : null;
            $this->templateCache[$key] = $channel instanceof SupportTemplateChannel ? $channel->sentTemplate($name, $language) : null;
        }

        return $this->templateCache[$key];
    }

    /** @return array<string, mixed>|null arquivo ou localização de uma mensagem, para a tela */
    private function mediaItem(SupportConversation $c, SupportMessage $m): ?array
    {
        $media = is_array($m->media) ? $m->media : null;
        $type = $media['type'] ?? null;
        if (! $media || ! is_string($type)) {
            return null;
        }
        if ($type === 'location') {
            return isset($media['lat'], $media['lng']) && is_numeric($media['lat']) && is_numeric($media['lng'])
                ? ['type' => 'location', 'url' => 'https://www.google.com/maps/search/?api=1&query='.$media['lat'].','.$media['lng'], 'name' => $media['name'] ?? null] : null;
        }
        // Recebido que ainda não veio: o provedor guarda por 7 dias (abrir tenta baixar de novo).
        $inbound = $m->direction === 'IN';
        $available = ! empty($media['storageKey']) || ($inbound && ! empty($media['id']) && empty($media['error']) && $m->createdAt->gt(Carbon::now()->subDays(7)));

        return [
            'type' => $type,
            'mime' => $media['mime'] ?? null,
            'name' => $media['name'] ?? null,
            'size' => $media['size'] ?? null,
            'voice' => ! empty($media['voice']),
            'url' => $available ? '/superadmin/support/conversations/'.$c->id.'/files/'.$m->id : null,
            'error' => $available ? null : ($media['error'] ?? ($inbound ? 'O WhatsApp só guarda os arquivos recebidos por 7 dias.' : 'A cópia do arquivo não foi guardada.')),
        ];
    }
}
