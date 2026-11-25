<?php

namespace App\Modules\Support;

use App\Core\Database\Db;
use App\Core\Support\Phone;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use App\Modules\Support\Site\SiteChatChannel;
use App\Modules\Support\Site\SiteChatService;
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

    public const VERIFIED_HOURS = 24;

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

    public function __construct(private SupportChannels $channels, private SupportSettings $settings) {}

    // ---------------------------------------------------------------- lista

    /** @return array{conversations: list<array<string, mixed>>, more: bool, counts: array<string, int>} */
    public function listing(User $me, string $search = '', int $limit = 40): array
    {
        // Conversa sem mensagens é só um contato da agenda (Nova conversa).
        $q = SupportConversation::admin()->with('contact')->whereNotNull('lastMessageAt');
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
     * Contadores do menu e da lista. `attention` é o que o item do menu mostra: com o assistente ligado, as conversas
     * aguardando a equipe; sem ele (fase 1), também as que têm mensagem não lida.
     *
     * @return array{waiting: int, mine: int, unread: int, attention: int}
     */
    public function counts(User $me): array
    {
        $base = static fn () => SupportConversation::admin()->whereNotNull('lastMessageAt');
        $waiting = $base()->where('mode', 'HUMAN')->whereNull('assignedToId')->count();
        $unread = $base()->where('unread', '>', 0)->count();

        return [
            'waiting' => $waiting,
            'mine' => $base()->where('mode', 'HUMAN')->where('assignedToId', $me->id)->count(),
            'unread' => $unread,
            'attention' => $this->settings->assistantActive() ? $waiting : $base()->where(static fn ($q) => $q->where('unread', '>', 0)->orWhere(static fn ($w) => $w->where('mode', 'HUMAN')->whereNull('assignedToId')))->count(),
        ];
    }

    /**
     * Usuários ligados aos contatos, os escritórios de cada um e os nomes de quem atende, de uma vez para a página.
     *
     * @param  Collection<int, SupportConversation>  $conversations
     * @return array{users: Collection<string, User>, memberships: Collection<string, Collection<int, Membership>>, assignees: Collection<string, User>}
     */
    private function context(Collection $conversations): array
    {
        $userIds = $conversations->map(static fn (SupportConversation $c) => $c->contact?->userId)->filter()->unique()->values()->all();
        $users = $userIds ? User::admin()->whereIn('id', $userIds)->get(['id', 'name', 'email', 'phoneVerifiedAt', 'isActive', 'platformRole'])->keyBy('id') : collect();
        $memberships = $userIds ? Membership::admin()->whereIn('userId', $userIds)->where('status', 'ACTIVE')
            ->whereHas('tenant', static fn ($q) => $q->whereNull('deletedAt'))->with('tenant:id,name,status')->get()->groupBy('userId') : collect();
        $assigneeIds = $conversations->pluck('assignedToId')->filter()->unique()->values()->all();
        $assignees = $assigneeIds ? User::admin()->whereIn('id', $assigneeIds)->get(['id', 'name'])->keyBy('id') : collect();

        return compact('users', 'memberships', 'assignees');
    }

    /**
     * @param  array{users: Collection<string, User>, memberships: Collection<string, Collection<int, Membership>>, assignees: Collection<string, User>}  $context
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
            // O assistente de IA pode responder neste canal (no site, só com a IA ligada nos ajustes do chat).
            'assistant' => (bool) ($capabilities['assistant'] ?? true),
            'title' => $contact ? SupportContactsService::title($contact, $user) : 'Contato',
            'phone' => $contact?->phone ? Phone::formatE164($contact->phone) : null,
            'username' => $contact?->username,
            // No chat do site, o e-mail informado pelo visitante fica no lugar do celular.
            'email' => $contact?->email,
            'preview' => $c->lastPreview,
            'direction' => $c->lastDirection,
            'lastMessageAt' => $c->lastMessageAt,
            'unread' => (int) $c->unread,
            'mode' => $c->mode,
            'waiting' => $c->mode === 'HUMAN' && ! $c->assignedToId,
            'assignee' => $assignee ? ['id' => $assignee->id, 'name' => $assignee->name] : null,
            'windowOpen' => $this->windowOpen($c, $capabilities['windowHours'] ?? null),
            'verified' => $this->verified($c),
            'tenants' => $office,
            // Quem é só cliente do portal de um escritório aparece como tal (é cliente do escritório, não do Orvya).
            'portal' => $office ? [] : $portal,
            'rating' => $c->rating,
            'closed' => (bool) $c->closedAt,
            'hasInbound' => (bool) $c->lastInboundAt,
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

    private function verified(SupportConversation $c): bool
    {
        return $c->verifiedUserId !== null && (bool) $c->verifiedAt?->gt(Carbon::now()->subHours(self::VERIFIED_HOURS));
    }

    // ---------------------------------------------------------------- cabeçalho

    /** @return array<string, mixed> cabeçalho da conversa aberta: contato, usuário e escritórios, quem atende e o canal */
    public function detail(SupportConversation $c): array
    {
        $c->loadMissing('contact');
        $context = $this->context(collect([$c]));
        $contact = $c->contact;
        $user = $contact?->userId ? ($context['users'][$contact->userId] ?? null) : null;
        $channel = $this->channels->get($c->channel);
        $hours = $channel->capabilities()['windowHours'];
        $verified = $this->verified($c) && $c->verifiedUserId ? User::admin()->where('id', $c->verifiedUserId)->first(['id', 'name', 'email']) : null;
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
            'verifiedUser' => $verified ? ['id' => $verified->id, 'name' => $verified->name, 'email' => $verified->email, 'at' => $c->verifiedAt] : null,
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
            // Chat do site (e o mesmo chat dentro do app): de onde veio, a página em que a conversa começou (só o caminho),
            // a conta e o telefone informados nas etapas, o escritório da sessão (no app) e se a pessoa consultou há
            // menos de 2 min.
            'site' => ($origin = SiteChatChannel::origin($c)) ? $origin + ['present' => SiteChatService::present($c->id)] : null,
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
        $more = false;
        if ($after !== null && ctype_digit($after)) {
            $boundary = SupportMessage::admin()->where('conversationId', $c->id)->where('seq', $after)->value('createdAt');
            $list = $messages->where('seq', '>', $after)->orderBy('seq')->limit(500)->get();
            if ($boundary) {
                $events->where('createdAt', '>=', $boundary);
            }
            $log = $events->orderBy('createdAt')->limit(500)->get();
        } else {
            if ($before !== null && ctype_digit($before)) {
                $boundary = SupportMessage::admin()->where('conversationId', $c->id)->where('seq', $before)->value('createdAt');
                $messages->where('seq', '<', $before);
                if ($boundary) {
                    $events->where('createdAt', '<', $boundary);
                }
            }
            $list = $messages->orderByDesc('seq')->limit(self::PAGE + 1)->get();
            $more = $list->count() > self::PAGE;
            $list = $list->take(self::PAGE)->reverse()->values();
            if ($more && ($oldest = $list->first())) {
                $events->where('createdAt', '>=', $oldest->createdAt);
            }
            $log = $events->orderByDesc('createdAt')->limit(500)->get();
        }
        $senders = $list->pluck('senderId')->merge($log->pluck('actorId'))->filter()->unique()->values()->all();
        $names = $senders ? User::admin()->whereIn('id', $senders)->pluck('name', 'id') : collect();
        $items = $list->map(fn (SupportMessage $m) => $this->messageItem($c, $m, $names))
            ->concat($log->map(static fn (AuditLog $l) => [
                'key' => 'ev-'.$l->id, 'kind' => 'event', 'at' => $l->createdAt, 'order' => 2, 'seq' => '0', 'action' => $l->action,
                'text' => SupportEvents::text($l, $l->actorId ? ($names[$l->actorId] ?? null) : null),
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
        $base = ['key' => 'm-'.$m->id, 'id' => $m->id, 'seq' => (string) $m->seq, 'at' => $m->createdAt, 'type' => $m->type, 'typeLabel' => SupportMedia::TYPE_LABELS[$m->type] ?? null, 'text' => $m->body, 'media' => $this->mediaItem($c, $m)];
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
            'AI' => 'IA',
            default => match ($m->action) {
                'rating_request' => 'Pedido de nota',
                'closed_notice' => 'Aviso de encerramento',
                default => 'Resposta automática',
            },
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

    /** Contato com as conversas, para a exclusão a pedido do titular. */
    public static function contactOf(SupportConversation $c): ?SupportContact
    {
        return $c->contact()->first();
    }
}
