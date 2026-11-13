<?php

namespace App\Modules\WhatsApp;

use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\WhatsAppTemplate;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Modelos de mensagem da conta WhatsApp Business (porte do ODSign): sincronização com a Meta (de hora em hora e pelos
 * eventos do webhook), criação, edição, duplicação, exclusão (na Meta, sem desfazer) e os modelos recomendados para o
 * atendimento. Marketing fica de fora: o Orvya não tem aceite de marketing.
 */
class WhatsAppTemplatesService
{
    /**
     * Modelos recomendados para o atendimento (Utilidade, pt_BR, com a marca *Orvya*). Os textos passam pela
     * aprovação do responsável antes de irem para a análise da Meta (botão "Criar modelos recomendados").
     */
    public const RECOMMENDED = [
        'orvya_retomar_atendimento' => [
            'label' => 'Retomar o atendimento depois das 24 h',
            'category' => 'UTILITY',
            'body' => 'Olá, {{nome}}! Aqui é a equipe de suporte do *Orvya*. Estamos retomando o seu atendimento por aqui. Responda esta mensagem para continuar a conversa.',
            'footer' => 'Suporte Orvya · suporte@orvya.net',
            'buttons' => [['type' => 'reply', 'text' => 'Continuar o atendimento']],
        ],
        'orvya_resposta_equipe' => [
            'label' => 'Avisar que a equipe respondeu',
            'category' => 'UTILITY',
            'body' => 'Olá, {{nome}}! A equipe do *Orvya* respondeu ao seu pedido de suporte. Responda esta mensagem para ver a resposta e continuar o atendimento.',
            'footer' => 'Suporte Orvya · suporte@orvya.net',
            'buttons' => [['type' => 'reply', 'text' => 'Ver a resposta']],
        ],
    ];

    public function __construct(private WhatsAppSettings $settings, private AuditService $audit) {}

    /** @return list<array<string, mixed>> */
    public function rows(): array
    {
        return WhatsAppTemplate::admin()->where('status', '!=', 'DELETED')->orderBy('name')->orderBy('language')->get()
            ->map(fn (WhatsAppTemplate $t) => $this->row($t))->values()->all();
    }

    /** @return array<string, mixed> */
    public function row(WhatsAppTemplate $t): array
    {
        $form = TemplateBuilder::form($t);

        return [
            'id' => $t->id,
            'metaId' => $t->metaId,
            'name' => $t->name,
            'language' => $t->language,
            'languageLabel' => TemplateBuilder::LANGUAGES[$t->language] ?? $t->language,
            'category' => $t->category,
            'categoryLabel' => TemplateSchema::CATEGORY_LABELS[$t->category] ?? $t->category,
            'status' => $t->status,
            'statusLabel' => TemplateSchema::STATUS_LABELS[$t->status] ?? $t->status,
            'quality' => $t->quality,
            'qualityLabel' => $t->quality ? (TemplateSchema::QUALITY_LABELS[$t->quality] ?? $t->quality) : null,
            'rejectedReason' => $t->rejectedReason ? (TemplateSchema::REJECTION_LABELS[$t->rejectedReason] ?? $t->rejectedReason) : null,
            'statusDetail' => $t->statusDetail,
            'preview' => TemplateSchema::preview($t),
            'parameters' => TemplateSchema::parameters($t),
            'form' => $form,
            'editable' => $form !== null && in_array($t->status, ['APPROVED', 'REJECTED', 'PAUSED'], true),
            'deletable' => $t->status !== 'DISABLED',
            'sendable' => $t->status === 'APPROVED' && $t->category === 'UTILITY',
            'updatedAt' => $t->syncedAt ?? $t->updatedAt,
        ];
    }

    /** @return array<string, mixed> o que a aba Modelos precisa além da lista */
    public function catalog(): array
    {
        $existing = WhatsAppTemplate::admin()->where('status', '!=', 'DELETED')->where('language', 'pt_BR')->pluck('name')->all();

        return [
            'templates' => $this->rows(),
            'languages' => array_map(static fn ($v, $l) => ['value' => $v, 'label' => $l], array_keys(TemplateBuilder::LANGUAGES), TemplateBuilder::LANGUAGES),
            'categories' => array_map(static fn ($c) => ['value' => $c, 'label' => TemplateSchema::CATEGORY_LABELS[$c]], TemplateBuilder::CATEGORIES),
            'variables' => array_values(array_map(static fn ($k, $v) => ['key' => $k] + $v, array_keys(TemplateSchema::VARIABLES), TemplateSchema::VARIABLES)),
            'recommended' => array_values(array_map(static fn ($name, $r) => ['name' => $name, 'label' => $r['label'], 'category' => $r['category'], 'body' => $r['body'], 'footer' => $r['footer'], 'buttons' => array_column($r['buttons'], 'text'), 'exists' => in_array($name, $existing, true)], array_keys(self::RECOMMENDED), self::RECOMMENDED)),
            'syncedAt' => $this->settings->snapshot()['templatesSyncedAt'] ?? null,
        ];
    }

    public function find(string $id): WhatsAppTemplate
    {
        return WhatsAppTemplate::admin()->where('id', $id)->first() ?? throw Errors::notFound('Modelo não encontrado.');
    }

    /** Traz os modelos da Meta (cria, atualiza e marca como excluídos os que sumiram). Devolve quantos vieram. */
    public function sync(?MetaClient $client = null): int
    {
        $remote = ($client ?? $this->settings->client())->templates();
        $seen = [];
        foreach ($remote as $t) {
            if (is_array($t) && is_string($t['name'] ?? null) && $t['name'] !== '') {
                $seen[] = $this->upsert($t)->id;
            }
        }
        WhatsAppTemplate::admin()->when($seen, static fn ($q) => $q->whereNotIn('id', $seen))->where('status', '!=', 'DELETED')->update(['status' => 'DELETED', 'syncedAt' => Carbon::now()]);
        $snapshot = $this->settings->snapshot();
        $snapshot['templatesSyncedAt'] = WhatsAppSettings::now();
        $this->settings->saveSnapshot($snapshot);

        return count($seen);
    }

    /** @param  array<string, mixed>  $t  modelo como a Graph API devolve */
    public function upsert(array $t, ?string $by = null, ?array $variables = null): WhatsAppTemplate
    {
        $language = str_replace('-', '_', (string) ($t['language'] ?? ''));
        $name = (string) ($t['name'] ?? '');
        $row = (! empty($t['id']) ? WhatsAppTemplate::admin()->where('metaId', (string) $t['id'])->first() : null)
            ?? WhatsAppTemplate::admin()->where('name', $name)->where('language', $language)->first();
        $quality = is_array($t['quality_score'] ?? null) ? ($t['quality_score']['score'] ?? null) : null;
        $reason = is_string($t['rejected_reason'] ?? null) && $t['rejected_reason'] !== 'NONE' ? $t['rejected_reason'] : null;
        $data = [
            'metaId' => ! empty($t['id']) && is_scalar($t['id']) ? (string) $t['id'] : $row?->metaId,
            'name' => $name !== '' ? $name : $row?->name,
            'language' => $language !== '' ? $language : $row?->language,
            'category' => strtoupper((string) ($t['category'] ?? $row?->category ?? 'UTILITY')),
            'status' => strtoupper((string) ($t['status'] ?? $row?->status ?? 'PENDING')),
            'parameterFormat' => isset($t['parameter_format']) && is_string($t['parameter_format']) ? strtoupper($t['parameter_format']) : $row?->parameterFormat,
            'components' => is_array($t['components'] ?? null) ? array_values($t['components']) : ($row?->components ?? []),
            'quality' => is_string($quality) ? strtoupper($quality) : $row?->quality,
            'rejectedReason' => $reason,
            'syncedAt' => Carbon::now(),
        ] + ($variables !== null ? ['variables' => $variables ?: null] : []);
        if ($row) {
            $row->update($data);

            return $row;
        }

        return WhatsAppTemplate::admin()->create($data + ['createdById' => $by]);
    }

    /**
     * Cria o modelo na Meta (fica "Em análise" até a aprovação) e guarda a versão que a Meta gravou.
     *
     * @param  array<string, mixed>  $data  formulário validado (Schemas::template)
     */
    public function create(array $data, ?string $by = null): WhatsAppTemplate
    {
        if (! in_array($data['category'] ?? '', TemplateBuilder::CATEGORIES, true)) {
            throw Errors::field('category', 'Escolha Utilidade ou Autenticação: o Orvya não cria modelos de Marketing.');
        }
        if (WhatsAppTemplate::admin()->where('name', $data['name'])->where('language', $data['language'])->where('status', '!=', 'DELETED')->exists()) {
            throw Errors::field('name', 'Já existe um modelo com este nome neste idioma.');
        }
        $this->assertValid($data);
        $built = TemplateBuilder::build($data);
        $client = $this->settings->client();
        try {
            $res = $client->createTemplate($built['payload']);
        } catch (MetaApiException $e) {
            Log::warning('WhatsApp: a Meta recusou o modelo', ['template' => $data['name'], 'error' => $e->getMessage()]);
            throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
        }
        $remote = ['id' => $res['id'] ?? null, 'name' => $data['name'], 'language' => $data['language'], 'category' => $res['category'] ?? $data['category'], 'status' => $res['status'] ?? 'PENDING', 'components' => $built['payload']['components']];
        if (! empty($res['id'])) {
            try {
                // Versão "oficial" do modelo (textos de autenticação e botões como a Meta guarda).
                $remote = $client->template((string) $res['id']) + $remote;
            } catch (MetaApiException) {
            }
        }
        $t = $this->upsert($remote, $by, $built['variables']);
        $this->audit->log(['action' => 'whatsapp.template.create', 'entity' => 'WhatsAppTemplate', 'entityId' => $t->id, 'tenantId' => null, 'after' => ['name' => $t->name, 'language' => $t->language, 'category' => $t->category, 'status' => $t->status]]);

        return $t;
    }

    /**
     * Edita os components na Meta (o modelo volta para análise) e relê a versão gravada. Nome, idioma e categoria não
     * mudam. Aprovado: até 1 edição a cada 24 h e 10 a cada 30 dias.
     *
     * @param  array<string, mixed>  $data
     */
    public function update(WhatsAppTemplate $t, array $data): WhatsAppTemplate
    {
        if (! in_array($t->status, ['APPROVED', 'REJECTED', 'PAUSED'], true)) {
            throw Errors::rule('WHATSAPP_TEMPLATE_LOCKED', 'Só modelos aprovados, recusados ou pausados podem ser editados.');
        }
        if (! $t->metaId) {
            throw Errors::rule('WHATSAPP_TEMPLATE_NO_ID', 'Este modelo ainda não tem ID na Meta: sincronize antes de editar.');
        }
        $data = ['name' => $t->name, 'language' => $t->language, 'category' => $t->category === 'AUTHENTICATION' ? 'AUTHENTICATION' : 'UTILITY'] + $data;
        $this->assertValid($data);
        $built = TemplateBuilder::build($data);
        $payload = ['components' => $built['payload']['components']] + array_intersect_key($built['payload'], ['message_send_ttl_seconds' => true]);
        $client = $this->settings->client();
        try {
            $client->editTemplate($t->metaId, $payload);
        } catch (MetaApiException $e) {
            throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
        }
        try {
            $this->upsert($client->template($t->metaId), null, $built['variables']);
        } catch (MetaApiException) {
            $t->update(['components' => $payload['components'], 'status' => 'PENDING', 'variables' => $built['variables'] ?: null]);
        }
        $this->audit->log(['action' => 'whatsapp.template.update', 'entity' => 'WhatsAppTemplate', 'entityId' => $t->id, 'tenantId' => null, 'after' => ['name' => $t->name, 'language' => $t->language]]);

        return $t->refresh();
    }

    /** Exclui na Meta, sem desfazer. Excluir um modelo aprovado bloqueia o nome por 30 dias; desativado não exclui. */
    public function delete(WhatsAppTemplate $t): void
    {
        if ($t->status === 'DISABLED') {
            throw Errors::rule('WHATSAPP_TEMPLATE_DISABLED', 'A Meta não permite excluir modelos desativados.');
        }
        if ($t->status !== 'DELETED') {
            try {
                $this->settings->client()->deleteTemplate($t->name, $t->metaId ?: null);
            } catch (MetaApiException $e) {
                throw Errors::rule('WHATSAPP_META_ERROR', $e->getMessage());
            }
        }
        $this->audit->log(['action' => 'whatsapp.template.delete', 'entity' => 'WhatsAppTemplate', 'entityId' => $t->id, 'tenantId' => null, 'before' => ['name' => $t->name, 'language' => $t->language, 'status' => $t->status]]);
        $t->delete();
    }

    /**
     * Cria os recomendados que faltam (pt_BR). Os textos ficam em RECOMMENDED e vão para a análise da Meta.
     *
     * @return array{created: list<string>, errors: list<string>}
     */
    public function createRecommended(?string $by = null): array
    {
        $created = [];
        $errors = [];
        foreach (self::RECOMMENDED as $name => $r) {
            if (WhatsAppTemplate::admin()->where('name', $name)->where('language', 'pt_BR')->where('status', '!=', 'DELETED')->exists()) {
                continue;
            }
            try {
                $this->create(['name' => $name, 'language' => 'pt_BR', 'category' => $r['category'], 'body' => $r['body'], 'footer' => $r['footer'], 'buttons' => $r['buttons']], $by);
                $created[] = $name;
            } catch (Throwable $e) {
                $errors[] = $name.': '.$e->getMessage();
            }
        }

        return ['created' => $created, 'errors' => $errors];
    }

    /** @param  array<string, mixed>  $data */
    private function assertValid(array $data): void
    {
        $problems = TemplateBuilder::problems($data);
        if ($problems) {
            throw Errors::validation(array_map(static fn ($path, $message) => ['path' => $path, 'message' => $message], array_keys($problems), $problems));
        }
    }

    // ---------------------------------------------------------------- eventos do webhook

    /** @param  array<string, mixed>  $value */
    private function findFromEvent(array $value): ?WhatsAppTemplate
    {
        $id = is_scalar($value['message_template_id'] ?? null) ? (string) $value['message_template_id'] : '';
        // Os webhooks trazem o idioma com hífen ("pt-BR"); a API e o banco usam sublinhado ("pt_BR").
        $language = str_replace('-', '_', (string) ($value['message_template_language'] ?? ''));
        $name = is_string($value['message_template_name'] ?? null) ? $value['message_template_name'] : '';

        return ($id !== '' ? WhatsAppTemplate::admin()->where('metaId', $id)->first() : null)
            ?? ($name !== '' ? WhatsAppTemplate::admin()->where('name', $name)->where('language', $language)->first() : null);
    }

    /** @param  array<string, mixed>  $value  campo message_template_status_update */
    public function statusEvent(array $value): void
    {
        $t = $this->findFromEvent($value);
        $event = strtoupper((string) ($value['event'] ?? ''));
        if (! $t || $event === 'UNARCHIVED') {
            $this->syncQuietly(); // modelo novo para o Orvya ou volta ao status anterior ao arquivamento: lê da Meta

            return;
        }
        $status = match ($event) {
            'REINSTATED' => 'APPROVED',
            'FLAGGED', '' => $t->status,
            default => $event,
        };
        $reason = is_string($value['reason'] ?? null) ? $value['reason'] : null;
        $detail = is_array($value['other_info'] ?? null) && is_string($value['other_info']['description'] ?? null) ? $value['other_info']['description'] : null;
        $t->update([
            'status' => $status,
            'rejectedReason' => $reason && $reason !== 'NONE' ? $reason : ($status === 'REJECTED' ? $t->rejectedReason : null),
            'statusDetail' => $detail ?? ($event === 'FLAGGED' ? 'Sinalizado pela Meta: qualidade em queda.' : null),
            'syncedAt' => Carbon::now(),
        ]);
    }

    /** @param  array<string, mixed>  $value  campo message_template_quality_update */
    public function qualityEvent(array $value): void
    {
        if ($t = $this->findFromEvent($value)) {
            $t->update(['quality' => strtoupper(is_string($value['new_quality_score'] ?? null) ? $value['new_quality_score'] : 'UNKNOWN'), 'syncedAt' => Carbon::now()]);
        }
    }

    /**
     * Reclassificação de categoria: o aviso prévio (24 h) traz `correct_category` e vira observação no modelo; a
     * mudança feita traz `new_category`.
     *
     * @param  array<string, mixed>  $value  campo template_category_update
     */
    public function categoryEvent(array $value): void
    {
        $t = $this->findFromEvent($value);
        if (! $t) {
            return;
        }
        if (! empty($value['correct_category']) && is_string($value['correct_category'])) {
            $when = isset($value['category_update_timestamp']) && is_numeric($value['category_update_timestamp'])
                ? ' em '.Carbon::createFromTimestamp((int) $value['category_update_timestamp'])->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i') : '';
            $label = TemplateSchema::CATEGORY_LABELS[strtoupper($value['correct_category'])] ?? $value['correct_category'];
            $t->update(['statusDetail' => "A Meta vai reclassificar este modelo para {$label}{$when}."]);

            return;
        }
        if (! empty($value['new_category']) && is_string($value['new_category'])) {
            $t->update(['category' => strtoupper($value['new_category']), 'statusDetail' => null, 'syncedAt' => Carbon::now()]);
        }
    }

    public function syncQuietly(): void
    {
        try {
            if ($this->settings->configured()) {
                $this->sync();
            }
        } catch (Throwable $e) {
            Log::warning('WhatsApp: falha ao sincronizar os modelos', ['error' => $e->getMessage()]);
        }
    }
}
