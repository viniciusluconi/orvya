<?php

namespace App\Modules\WhatsApp;

use App\Core\Errors\Errors;
use App\Core\Support\Phone;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WhatsAppTemplate;
use App\Modules\Support\Outreach\OutreachConsent;
use App\Modules\Support\SupportContactsService;
use App\Modules\Support\SupportEvents;
use App\Modules\Support\SupportMedia;
use App\Modules\Support\SupportRecorder;
use App\Modules\Support\SupportTemplateChannel;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * Canal WhatsApp do atendimento (Cloud API da Meta). Mensagem livre (texto, emoji, arquivo e botões) só dentro da
 * janela de 24 h depois da última mensagem da pessoa, pelo número que recebeu; fora dela, só modelo aprovado.
 * Quem só tem BSUID (nome de usuário, sem número compartilhado) recebe pelo campo `recipient`.
 */
class WhatsAppChannel implements SupportTemplateChannel
{
    public const KEY = 'WHATSAPP';

    public const WINDOW_HOURS = 24;

    public const MAX_TEXT = 4096;

    /** Categorias que a equipe envia em Enviar modelo (Autenticação só leva códigos). */
    public const TEAM_CATEGORIES = ['UTILITY', 'MARKETING'];

    private const MARKETING_REFUSED = 'A pessoa pediu para não receber novidades e ofertas: modelos de Marketing não saem para ela.';

    private const MARKETING_UNCONFIRMED = 'A pessoa ainda não aceitou novidades e ofertas: modelos de Marketing só saem para quem deu o aceite (Política de Privacidade). Use um modelo de Utilidade ou responda na conversa.';

    public function __construct(
        private WhatsAppSettings $settings,
        private SupportRecorder $recorder,
        private SupportMedia $media,
        private OutreachConsent $consent,
    ) {}

    public function key(): string
    {
        return self::KEY;
    }

    public function label(): string
    {
        return 'WhatsApp';
    }

    /** `wa:` e o número no formato da Cloud API (igual para enviadas e recebidas) ou `bsuid:` quando não há número. */
    public function keyFor(?string $phone, ?string $externalId = null): ?string
    {
        if ($phone) {
            return 'wa:'.Phone::whatsapp($phone);
        }

        return $externalId && MetaClient::isBsuid($externalId) ? 'bsuid:'.$externalId : null;
    }

    public function ready(): bool
    {
        return $this->settings->ready();
    }

    public function unavailableReason(): ?string
    {
        return $this->settings->unavailableReason();
    }

    public function capabilities(): array
    {
        return ['windowHours' => self::WINDOW_HOURS, 'templates' => true, 'buttons' => true, 'media' => SupportMedia::rules(), 'maxText' => self::MAX_TEXT];
    }

    /** Destinatário da conversa: o celular (E.164) ou o BSUID. */
    public static function target(SupportConversation $c): ?string
    {
        if (str_starts_with($c->channelKey, 'wa:')) {
            $digits = substr($c->channelKey, 3);

            return $digits !== '' ? Phone::fromWaId($digits) : null;
        }
        if (str_starts_with($c->channelKey, 'bsuid:')) {
            $bsuid = substr($c->channelKey, 6);

            return MetaClient::isBsuid($bsuid) ? $bsuid : null;
        }

        return null;
    }

    public static function windowOpen(SupportConversation $c): bool
    {
        return (bool) $c->lastInboundAt?->copy()->addHours(self::WINDOW_HOURS)->isFuture();
    }

    public function replyBlocked(SupportConversation $c): ?string
    {
        if ($why = $this->settings->unavailableReason()) {
            return $why;
        }
        if (! self::target($c)) {
            return 'Sem número: responda quando a pessoa escrever de novo com o número.';
        }
        if (! self::windowOpen($c)) {
            return $c->lastInboundAt
                ? 'A janela de 24 h está fechada: o WhatsApp só aceita mensagem livre até 24 h depois da última mensagem da pessoa. Envie um modelo aprovado.'
                : 'A pessoa ainda não escreveu: comece a conversa com um modelo aprovado.';
        }

        return null;
    }

    // ---------------------------------------------------------------- envio

    /** @param  array{author: string, senderId?: string|null, action: string}  $meta */
    private function record(SupportConversation $c, array $meta, array $attributes, bool $touch = true): SupportMessage
    {
        return $this->recorder->outgoing($c, ['author' => $meta['author'], 'senderId' => $meta['senderId'] ?? null, 'action' => $meta['action'], 'phoneNumberId' => $c->phoneNumberId] + $attributes, $touch);
    }

    /** @param  array<string, mixed>  $res  resposta do envio: {contacts: [{wa_id|user_id}], messages: [{id, message_status?}]} */
    private function accepted(SupportMessage $m, MetaClient $client, array $res, array $extra = []): void
    {
        $status = $res['messages'][0]['message_status'] ?? null;
        // Ritmo de envio do portfólio em avaliação: a Meta segura a mensagem e pode descartá-la (135000).
        $held = in_array($status, ['held_for_quality_assessment', 'paused'], true);
        $m->update($extra + [
            'status' => 'accepted',
            'wamid' => isset($res['messages'][0]['id']) && is_string($res['messages'][0]['id']) ? $res['messages'][0]['id'] : null,
            'waId' => isset($res['contacts'][0]['wa_id']) && is_scalar($res['contacts'][0]['wa_id']) ? (string) $res['contacts'][0]['wa_id'] : null,
            'bsuid' => isset($res['contacts'][0]['user_id']) && is_string($res['contacts'][0]['user_id']) ? $res['contacts'][0]['user_id'] : null,
            'phoneNumberId' => $m->phoneNumberId ?: $client->phoneNumberId(),
            'errorCode' => null,
            'error' => $held ? 'Retida pela Meta para avaliação de qualidade: pode atrasar ou não ser entregue.' : null,
        ]);
    }

    private function failed(SupportMessage $m, string $error, ?string $code = null, array $extra = []): void
    {
        $m->update($extra + ['status' => 'failed', 'failedAt' => Carbon::now(), 'errorCode' => $code, 'error' => mb_substr($error, 0, 500)]);
        Log::warning('WhatsApp: mensagem não enviada', ['message' => $m->id, 'action' => $m->action, 'code' => $code]);
    }

    public function sendText(SupportConversation $c, string $text, array $meta): SupportMessage
    {
        $text = $this->format($text);
        $m = $this->record($c, $meta, ['type' => 'text', 'body' => $text]);
        $to = self::target($c);
        if (! $to || ! $this->settings->ready()) {
            $this->failed($m, $to ? (string) $this->settings->unavailableReason() : 'Sem número para responder.');

            return $m;
        }
        $client = $this->settings->client();
        try {
            $this->accepted($m, $client, $client->sendText($to, $text, $c->phoneNumberId, str_contains($text, 'https://')));
        } catch (MetaApiException $e) {
            $this->failed($m, $e->getMessage(), $e->metaCode !== null ? (string) $e->metaCode : null);
        }

        return $m;
    }

    public function sendMedia(SupportConversation $c, array $file, ?string $caption, array $meta): SupportMessage
    {
        $media = ['type' => $file['type'], 'mime' => $file['mime'], 'name' => $file['name'], 'size' => $file['size']];
        $m = $this->record($c, $meta, ['type' => $file['type'], 'body' => $caption, 'media' => $media]);
        try {
            $key = SupportMedia::key($c->id, 'OUT', $m->id);
            $this->media->put($key, $file['contents']);
            $media['storageKey'] = $key;
        } catch (Throwable $e) {
            Log::warning('WhatsApp: cópia do arquivo enviado não guardada', ['message' => $m->id, 'error' => $e->getMessage()]);
        }
        $to = self::target($c);
        if (! $to || ! $this->settings->ready()) {
            $this->failed($m, $to ? (string) $this->settings->unavailableReason() : 'Sem número para responder.', null, ['media' => $media]);

            return $m;
        }
        $client = $this->settings->client();
        try {
            $media['id'] = $client->uploadMedia($file['contents'], $file['mime'], $file['name'], $c->phoneNumberId);
            $this->accepted($m, $client, $client->sendMedia($to, $file['type'], $media['id'], $caption, $file['name'], $c->phoneNumberId), ['media' => $media]);
        } catch (MetaApiException $e) {
            $this->failed($m, $e->getMessage(), $e->metaCode !== null ? (string) $e->metaCode : null, ['media' => $media]);
        }

        return $m;
    }

    public function sendInteractive(SupportConversation $c, string $text, array $interactive, array $meta): SupportMessage
    {
        $text = $this->format($text);
        $summary = ['type' => $interactive['type']];
        if ($interactive['type'] === 'button') {
            $summary['buttons'] = array_map(static fn ($b) => ['id' => $b['id'], 'title' => $b['title']], array_slice($interactive['buttons'] ?? [], 0, 3));
        } else {
            $summary['button'] = $interactive['button'] ?? 'Escolher';
            $summary['rows'] = array_values(array_merge(...array_map(static fn ($s) => array_map(static fn ($r) => ['id' => $r['id'], 'title' => $r['title']] + (isset($r['description']) ? ['description' => $r['description']] : []), $s['rows']), $interactive['sections'] ?? [])));
        }
        $m = $this->record($c, $meta, ['type' => 'interactive', 'body' => $text, 'interactive' => $summary]);
        $to = self::target($c);
        if (! $to || ! $this->settings->ready()) {
            $this->failed($m, $to ? (string) $this->settings->unavailableReason() : 'Sem número para responder.');

            return $m;
        }
        $client = $this->settings->client();
        try {
            $this->accepted($m, $client, $client->sendInteractive($to, $text, $interactive, $c->phoneNumberId));
        } catch (MetaApiException $e) {
            $this->failed($m, $e->getMessage(), $e->metaCode !== null ? (string) $e->metaCode : null);
        }

        return $m;
    }

    // ---------------------------------------------------------------- modelos

    /**
     * Modelos aprovados de Utilidade e de Marketing, Utilidade primeiro, com os campos e a prévia. Marketing não sai
     * para quem pediu para parar as novidades e, sem o aceite delas no app, vem com o aviso (`notice`).
     */
    public function templatesFor(SupportConversation $c, User $by): array
    {
        $known = $this->known($c, $by);
        $out = [];
        // orderByDesc('category'): UTILITY antes de MARKETING.
        $templates = WhatsAppTemplate::admin()->where('status', 'APPROVED')->whereIn('category', self::TEAM_CATEGORIES)->orderByDesc('category')->orderBy('name')->orderBy('language')->get();
        $marketing = $templates->contains('category', 'MARKETING') ? $this->marketingConsent($c) : null;
        foreach ($templates as $t) {
            $guess = TemplateSchema::guess($t);
            $fields = [];
            foreach (self::fields($t) as $p) {
                $variable = $guess[$p['key']] ?? null;
                $fields[] = [
                    'key' => $p['key'],
                    'component' => $p['component'],
                    'label' => $variable && isset(TemplateSchema::VARIABLES[$variable]) ? TemplateSchema::VARIABLES[$variable]['label'] : $p['label'],
                    'hint' => match (true) {
                        ($p['kind'] ?? null) === 'copy_code' => 'Vai no botão Copiar código (até '.TemplateBuilder::COUPON_MAX.' caracteres).',
                        $p['component'] === 'button' => 'Final do link do botão: '.str_replace('{{1}}', '…', (string) ($p['url'] ?? '')),
                        default => $p['label'],
                    },
                    // A tela mostra uma vez a informação repetida (o cupom no texto e no botão) e copia o valor.
                    'variable' => $variable,
                    'kind' => $p['kind'] ?? null,
                    'value' => $variable ? ($known[$variable] ?? '') : '',
                ];
            }
            $header = TemplateSchema::component($t, 'HEADER');
            $blocked = $this->blockedForTeam($c, $t, $marketing);
            $out[] = [
                'id' => $t->id,
                'name' => $t->name,
                'language' => TemplateBuilder::LANGUAGES[$t->language] ?? $t->language,
                'category' => $t->category,
                'categoryLabel' => TemplateSchema::CATEGORY_LABELS[$t->category] ?? $t->category,
                // Texto com os {{…}} para a prévia preencher com o que a equipe digita, como vai chegar.
                'preview' => ['header' => $header && strtoupper((string) ($header['format'] ?? 'TEXT')) === 'TEXT' ? (string) ($header['text'] ?? '') : null, 'body' => (string) (TemplateSchema::component($t, 'BODY')['text'] ?? '')] + array_intersect_key(TemplateSchema::preview($t), ['footer' => true, 'buttons' => true, 'media' => true]),
                'fields' => $fields,
                'blocked' => $blocked,
                'notice' => null,
            ];
        }

        return $out;
    }

    /** @return list<array<string, mixed>> parâmetros que a equipe preenche */
    private static function fields(WhatsAppTemplate $t): array
    {
        return array_values(array_filter(TemplateSchema::parameters($t), static fn ($p) => ! ($p['component'] === 'header' && isset($p['kind']))));
    }

    private function blocked(SupportConversation $c, WhatsAppTemplate $t): ?string
    {
        $header = TemplateSchema::component($t, 'HEADER');
        if ($header && strtoupper((string) ($header['format'] ?? 'TEXT')) !== 'TEXT') {
            return 'Modelo com arquivo no cabeçalho: envie pelo WhatsApp Manager.';
        }

        return self::target($c) ? null : 'Conversa sem número nem identificador do WhatsApp.';
    }

    /**
     * Além do que impede qualquer envio, Marketing só para quem aceitou novidades e ofertas: a recusa e a falta de
     * aceite bloqueiam, como a Política de Privacidade promete (o consentimento é a base das ofertas).
     */
    private function blockedForTeam(SupportConversation $c, WhatsAppTemplate $t, ?bool $marketing): ?string
    {
        return $this->blocked($c, $t) ?? ($t->category === 'MARKETING' && $marketing !== true ? ($marketing === false ? self::MARKETING_REFUSED : self::MARKETING_UNCONFIRMED) : null);
    }

    /**
     * Novidades e ofertas para o número da conversa: true (aceitou no app), false (pediu para parar) ou null (sem
     * decisão). Sem número, só com o BSUID, o pedido para parar não fica no consentimento: vale o feito na conversa.
     */
    private function marketingConsent(SupportConversation $c): ?bool
    {
        $phone = $c->contact()->first()?->phone;
        if ($phone) {
            return $this->consent->state($phone)['MARKETING'];
        }

        return AuditLog::admin()->where('entity', SupportEvents::ENTITY)->where('entityId', $c->id)->where('action', 'support.optout')->exists() ? false : null;
    }

    /** O que se sabe da pessoa para preencher os modelos: nome, escritório, plano e quem envia. @return array<string, string> */
    private function known(SupportConversation $c, User $by): array
    {
        $contact = $c->contact()->first();
        $user = $contact?->userId ? User::admin()->where('id', $contact->userId)->first(['id', 'name']) : null;
        $title = $contact ? SupportContactsService::title($contact, $user) : '';
        $first = static fn (string $name) => trim(Str::before(trim($name), ' '));
        $membership = $user ? Membership::admin()->where('userId', $user->id)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->orderByDesc('isAdmin')->first(['tenantId']) : null;
        $tenant = $membership ? Tenant::admin()->with('subscription.plan')->where('id', $membership->tenantId)->first() : null;

        return array_filter([
            'nome' => $title !== '' && ! str_starts_with($title, '+') && ! str_starts_with($title, '@') && $title !== 'Sem número' ? $first($title) : null,
            'escritorio' => $tenant?->name,
            'plano' => $tenant?->subscription?->plan?->name,
            'remetente' => $first((string) $by->name),
        ], static fn ($v) => is_string($v) && $v !== '');
    }

    /**
     * Modelo aprovado de Utilidade ou de Marketing, que a conversa pode receber, com todos os campos preenchidos.
     *
     * @param  array<string, string>  $values
     * @return array{0: WhatsAppTemplate, 1: array<string, string>}
     */
    private function prepare(SupportConversation $c, string $templateId, array $values): array
    {
        $t = WhatsAppTemplate::admin()->where('id', $templateId)->first();
        if (! $t || $t->status !== 'APPROVED' || ! in_array($t->category, self::TEAM_CATEGORIES, true)) {
            throw Errors::field('templateId', 'Escolha um modelo de Utilidade ou de Marketing aprovado pela Meta.');
        }
        if ($why = $this->blockedForTeam($c, $t, $t->category === 'MARKETING' ? $this->marketingConsent($c) : null)) {
            throw Errors::field('templateId', $why);
        }
        $filled = [];
        foreach (self::fields($t) as $p) {
            $value = trim((string) ($values[$p['key']] ?? ''));
            if ($value === '') {
                throw Errors::field('values', 'Preencha '.mb_strtolower($p['label']).'.');
            }
            if (($p['kind'] ?? null) === 'copy_code' && mb_strlen($value) > TemplateBuilder::COUPON_MAX) {
                throw Errors::field('values', 'O código do cupom passa de '.TemplateBuilder::COUPON_MAX.' caracteres, o limite do botão Copiar código.');
            }
            $filled[$p['key']] = $value;
        }

        return [$t, $filled];
    }

    public function checkTemplate(SupportConversation $c, string $templateId, array $values): void
    {
        $this->prepare($c, $templateId, $values);
    }

    public function sendTemplate(SupportConversation $c, string $templateId, array $values, array $meta): SupportMessage
    {
        [$t, $filled] = $this->prepare($c, $templateId, $values);
        $m = $this->record($c, $meta, ['type' => 'template', 'templateName' => $t->name, 'templateLanguage' => $t->language, 'body' => TemplateSchema::render($t, $filled)]);
        $to = self::target($c);
        $client = $this->settings->client();
        try {
            $this->accepted($m, $client, $client->sendTemplate((string) $to, $t->name, $t->language, TemplateSchema::components($t, $filled), 'orvya:'.$m->id, $c->phoneNumberId));
        } catch (MetaApiException $e) {
            $this->failed($m, $e->getMessage(), $e->metaCode !== null ? (string) $e->metaCode : null);
        }

        return $m;
    }

    // ---------------------------------------------------------------- mensagens automáticas

    public function namedTemplate(string $name): ?array
    {
        $t = WhatsAppTemplate::admin()->where('name', $name)->where('language', 'pt_BR')->where('status', '!=', 'DELETED')->first();
        if (! $t) {
            return null;
        }
        $buttons = [];
        foreach (array_values((array) (TemplateSchema::component($t, 'BUTTONS')['buttons'] ?? [])) as $i => $b) {
            if (is_array($b)) {
                $buttons[] = ['index' => $i, 'type' => strtoupper((string) ($b['type'] ?? '')), 'text' => (string) ($b['text'] ?? '')];
            }
        }

        return [
            'id' => $t->id,
            'name' => $t->name,
            'status' => $t->status,
            'statusLabel' => TemplateSchema::STATUS_LABELS[$t->status] ?? $t->status,
            'category' => $t->category,
            'categoryLabel' => TemplateSchema::CATEGORY_LABELS[$t->category] ?? $t->category,
            'buttons' => $buttons,
            'preview' => TemplateSchema::preview($t),
        ];
    }

    /**
     * Aviso automático: o modelo aprovado pelo nome, com cada parâmetro preenchido pela variável que ele representa
     * (a correspondência guardada ao criar o modelo) e os payloads dos botões de resposta rápida. Para quem nunca
     * escreveu, a mensagem não mexe no resumo da lista (a conversa aparece quando a pessoa responder).
     */
    public function sendNamed(SupportConversation $c, string $name, array $variables, array $payloads, array $meta): SupportMessage
    {
        $t = WhatsAppTemplate::admin()->where('name', $name)->where('language', 'pt_BR')->where('status', 'APPROVED')->first();
        if (! $t || ! in_array($t->category, ['UTILITY', 'MARKETING'], true)) {
            throw Errors::rule('WHATSAPP_TEMPLATE_NOT_APPROVED', "O modelo {$name} não está aprovado pela Meta.");
        }
        if ($why = $this->blocked($c, $t)) {
            throw Errors::rule('WHATSAPP_TEMPLATE_BLOCKED', $why);
        }
        $guess = TemplateSchema::guess($t);
        $filled = [];
        foreach (self::fields($t) as $p) {
            if ($p['component'] === 'button') {
                continue; // link com variável: os modelos das mensagens automáticas usam links fixos
            }
            $variable = $guess[$p['key']] ?? null;
            $value = $variable !== null ? trim((string) ($variables[$variable] ?? '')) : '';
            if ($value === '') {
                throw Errors::rule('WHATSAPP_TEMPLATE_FIELDS', "O modelo {$name} tem um campo que a mensagem automática não preenche ({$p['label']}).");
            }
            $filled[$p['key']] = $value;
        }
        $m = $this->record($c, $meta, ['type' => 'template', 'templateName' => $t->name, 'templateLanguage' => $t->language, 'body' => TemplateSchema::render($t, $filled)], $c->lastInboundAt !== null);
        $client = $this->settings->client();
        try {
            $this->accepted($m, $client, $client->sendTemplate((string) self::target($c), $t->name, $t->language, TemplateSchema::components($t, $filled, $payloads), 'orvya:'.$m->id, $c->phoneNumberId));
        } catch (MetaApiException $e) {
            $this->failed($m, $e->getMessage(), $e->metaCode !== null ? (string) $e->metaCode : null);
        }

        return $m;
    }

    // ---------------------------------------------------------------- lida, digitando e arquivos

    public function markRead(SupportConversation $c, bool $typing = false): void
    {
        try {
            if (! $this->settings->ready() || ! self::windowOpen($c)) {
                return;
            }
            $last = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->whereNotNull('wamid')->orderByDesc('seq')->first(['wamid', 'phoneNumberId']);
            if ($last) {
                $this->settings->client()->markRead((string) $last->wamid, $last->phoneNumberId ?: $c->phoneNumberId, $typing);
            }
        } catch (Throwable $e) {
            Log::info('WhatsApp: não foi possível marcar a conversa como lida', ['conversation' => $c->id, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Baixa da Meta o arquivo recebido e guarda a cópia cifrada (a fila chama assim que a mensagem chega; abrir o
     * arquivo tenta de novo, se faltar). Erro passageiro não fica gravado; $retry relança para a fila tentar de novo.
     */
    public function fetchMedia(SupportMessage $m, bool $retry = false): array
    {
        $media = is_array($m->media) ? $m->media : [];
        if (! empty($media['storageKey']) || empty($media['id']) || ! empty($media['error']) || ! $this->settings->configured()) {
            return $media;
        }
        try {
            $client = $this->settings->client();
            $info = $client->media((string) $media['id']);
            if (($info['fileSize'] ?? 0) > SupportMedia::MAX_DOWNLOAD) {
                throw new MetaApiException('Arquivo de '.(int) ceil($info['fileSize'] / 1048576).' MB: grande demais para abrir no Atendimento.', null, null, null, 413);
            }
            $contents = $client->download($info['url'], SupportMedia::MAX_DOWNLOAD);
            $key = SupportMedia::key($m->conversationId, 'IN', $m->id);
            $this->media->put($key, $contents);
            $media = ['storageKey' => $key, 'size' => strlen($contents), 'mime' => $media['mime'] ?? $info['mimeType']] + $media;
        } catch (MetaApiException $e) {
            if ($e->transient()) {
                return $retry ? throw $e : $media;
            }
            $media['error'] = $e->getMessage();
        } catch (Throwable $e) {
            Log::warning('WhatsApp: arquivo recebido não guardado', ['message' => $m->id, 'error' => $e->getMessage()]);

            return $retry ? throw $e : $media;
        }
        $m->update(['media' => $media]);

        return $media;
    }

    // ---------------------------------------------------------------- formato e assistente

    /** Formato do WhatsApp: *negrito* (não **negrito**), link por extenso (não em Markdown) e até 4.096 caracteres. */
    public function format(string $text): string
    {
        $text = (string) preg_replace('/\*\*(.+?)\*\*/u', '*$1*', $text);
        $text = (string) preg_replace('/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/u', '$1: $2', $text);

        return mb_substr(trim($text), 0, self::MAX_TEXT);
    }

    public function promptSection(): string
    {
        return implode("\n", [
            'Canal: WhatsApp da plataforma (Cloud API da Meta).',
            '- Formatação do WhatsApp: *negrito* com um asterisco de cada lado, _itálico_, listas simples com "-". Nada de Markdown de link: escreva o endereço por extenso.',
            '- Mensagens curtas, de até 4.096 caracteres. Escreva a marca como *Orvya*.',
            '- Mensagem livre só até 24 h depois da última mensagem da pessoa.',
        ]);
    }

    public function history(SupportConversation $c, int $limit = 40): array
    {
        $rows = SupportMessage::admin()->where('conversationId', $c->id)->orderByDesc('seq')->limit($limit)->get(['direction', 'author', 'action', 'type', 'body', 'createdAt']);

        return $rows->reverse()->values()->map(static fn (SupportMessage $m) => [
            'role' => $m->direction === 'IN' ? 'user' : 'assistant',
            'text' => match (true) {
                $m->direction === 'IN' && ! $m->body && isset(SupportMedia::TYPE_LABELS[$m->type]) => '['.SupportMedia::TYPE_LABELS[$m->type].']',
                $m->direction === 'OUT' && $m->author === 'TEAM' => '[Equipe] '.$m->body,
                $m->direction === 'OUT' && $m->author === 'SYSTEM' && $m->action === 'outreach' => '[Aviso automático] '.$m->body,
                $m->direction === 'OUT' && $m->author === 'SYSTEM' => '[Resposta automática] '.$m->body,
                default => (string) $m->body,
            },
            'at' => $m->createdAt->utc()->format('Y-m-d\TH:i:s.v\Z'),
        ])->all();
    }
}
