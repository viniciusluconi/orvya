<?php

namespace App\Modules\Alerts;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\EventsService;
use App\Core\Shared\Enums;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\HearingSuggestionFeedback;
use App\Models\Matter;
use App\Models\Movement;
use App\Modules\Activities\ActivityUtils;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/** Central de notificações do usuário (lógica de alerts.controller.ts). */
class AlertsInboxService
{
    public function __construct(
        private EventsService $events,
        private MovementSuggestionsService $movementSuggestions,
        private AlertContextService $alertContext,
    ) {}

    /**
     * Registro do aviso (coluna do `Alert` → modelo): o processo do andamento, a atividade, o documento ou o
     * atendimento. Quem deixa de ver o registro deixa de ver o aviso.
     */
    public const SCOPES = [
        'movementMatterId' => Matter::class,
        'activityId' => Activity::class,
        'documentId' => Document::class,
        'consultationId' => Consultation::class,
        'matterId' => Matter::class,
    ];

    /** Regra de visibilidade do registro para o membro atual. */
    private static function visible(string $column): Closure
    {
        $m = Ctx::member();

        return match ($column) {
            'movementMatterId' => ActivityUtils::visibleMatterWhere($m),
            'activityId' => ActivityUtils::visibleActivityWhere($m),
            'documentId' => ActivityUtils::visibleDocumentWhere($m),
            'consultationId' => ActivityUtils::visibleConsultationWhere($m),
            'matterId' => ActivityUtils::visibleMatterWhere($m),
        };
    }

    /** O acesso pode ter sido revogado depois da entrega: lista, contadores e ações usam a mesma regra. */
    private function accessibleWhere(): Closure
    {
        $userId = Ctx::userId();
        $allowed = [];
        foreach (self::SCOPES as $column => $model) {
            $ids = Alert::query()->where('userId', $userId)->whereNotNull($column)->distinct()->pluck($column)->all();
            $allowed[$column] = $ids !== [] ? $model::query()->whereIn('id', $ids)->where(self::visible($column))->pluck('id')->all() : [];
        }

        return static function ($q) use ($userId, $allowed) {
            $q->where('userId', $userId);
            foreach ($allowed as $column => $ids) {
                $q->where(static fn ($w) => $w->whereNull($column)->orWhereIn($column, $ids));
            }
        };
    }

    /** Mesma regra de `accessibleWhere`, conferida só para este alerta (sem varrer todos os do usuário). */
    public function own(string $id): Alert
    {
        $a = Alert::query()->where('id', $id)->where('userId', Ctx::userId())->first();
        if (! $a) {
            throw Errors::notFound();
        }
        foreach (self::SCOPES as $column => $model) {
            if ($a->{$column} && ! $model::query()->where('id', $a->{$column})->where(self::visible($column))->exists()) {
                throw Errors::notFound();
            }
        }

        return $a;
    }

    /** @param array<string, mixed> $q */
    public function list(array $q): array
    {
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $where = $this->accessibleWhere();
        $filtered = static function ($query) use ($where, $q) {
            $query->where($where);
            if (! empty($q['category'])) {
                $query->where('category', $q['category']);
            }
            if (! empty($q['important'])) {
                $query->where('important', true);
            }
            if (! empty($q['unread'])) {
                $query->whereNull('readAt');
            } elseif (! empty($q['read'])) {
                $query->whereNotNull('readAt');
            }
        };
        $rows = Alert::query()->where($filtered)->orderByDesc('createdAt')->orderByDesc('id')->offset($offset)->limit($q['limit'] + 1)->get()->all();
        $total = Alert::query()->where($filtered)->count();
        $page = Pagination::toPage($rows, $offset, $q['limit'], $total);
        $items = array_map(static fn (Alert $a) => $a->toArray(), $page['items']);
        $page['items'] = $this->alertContext->decorate($this->movementSuggestions->decorate($items));

        return $page;
    }

    public function counts(): array
    {
        $accessible = $this->accessibleWhere();
        $where = static fn ($q) => $q->where($accessible)->whereNull('readAt');
        $groups = Alert::query()->where($where)->select('category', Database::raw('count(*) as n'))->groupBy('category')->toBase()->get();
        $important = Alert::query()->where($where)->where('important', true)->count();
        $byCategory = array_fill_keys(Enums::ALERT_CATEGORIES, 0);
        $unread = 0;
        foreach ($groups as $group) {
            $byCategory[$group->category] = (int) $group->n;
            $unread += (int) $group->n;
        }

        return ['unread' => $unread, 'important' => $important, 'byCategory' => $byCategory];
    }

    /** Ações em massa valem para a aba aberta: categoria, importantes ou todas. @param array{category?: string, important?: bool} $b */
    private static function bulkScope(array $b): Closure
    {
        return static function ($q) use ($b) {
            if (Js::truthy($b['category'] ?? null)) {
                $q->where('category', $b['category']);
            }
            if (! empty($b['important'])) {
                $q->where('important', true);
            }
        };
    }

    /** @param array{category?: string, important?: bool} $b */
    public function readAll(array $b): array
    {
        $now = Carbon::now();
        $count = Alert::query()->where($this->accessibleWhere())->whereNull('readAt')->where('createdAt', '<=', $now)->where(self::bulkScope($b))->update(['readAt' => $now]);
        $this->events->publish(Ctx::userId(), 'alert.read', []);

        return ['updated' => $count];
    }

    /** @param array{category?: string, important?: bool} $b */
    public function unreadAll(array $b): array
    {
        $count = Alert::query()->where($this->accessibleWhere())->whereNotNull('readAt')->where(self::bulkScope($b))->update(['readAt' => null]);
        $this->events->publish(Ctx::userId(), 'alert.updated', []);

        return ['updated' => $count];
    }

    /** @param array{createdAt?: string} $b */
    public function read(string $id, array $b): Alert
    {
        $a = $this->own($id);
        // Não marca como lidos os novos andamentos que chegaram depois da versão visualizada.
        $createdAt = Js::truthy($b['createdAt'] ?? null) ? Carbon::parse($b['createdAt'])->utc() : $a->createdAt;
        Alert::query()->where('id', $a->id)->where('userId', Ctx::userId())->where('createdAt', $createdAt)->whereNull('readAt')->update(['readAt' => Carbon::now()]);
        $this->events->publish(Ctx::userId(), 'alert.read', ['id' => $id]);

        // O acesso já foi conferido acima; só relê a linha atualizada.
        return Alert::query()->where('id', $a->id)->where('userId', Ctx::userId())->firstOrFail();
    }

    public function unread(string $id): Alert
    {
        $a = $this->own($id);
        $a->update(['readAt' => null]);
        $this->events->publish(Ctx::userId(), 'alert.updated', ['id' => $id]);

        return $a;
    }

    public function important(string $id, bool $important): Alert
    {
        $a = $this->own($id);
        $a->update(['important' => $important]);
        $this->events->publish(Ctx::userId(), 'alert.updated', ['id' => $id]);

        return $a;
    }

    public function handledSuggestion(string $id, string $movementId): array
    {
        $alert = $this->own($id);
        if (! in_array($movementId, $alert->movementIds, true)) {
            throw Errors::notFound();
        }
        Db::app()->update('UPDATE "Alert" SET "handledMovementIds" = array_append("handledMovementIds", ?::text) WHERE "tenantId" = ? AND id = ? AND "userId" = ? AND NOT (? = ANY("handledMovementIds"))', [$movementId, Ctx::tenantId(), $id, Ctx::userId(), $movementId]);
        $this->events->publish(Ctx::userId(), 'alert.updated', ['id' => $id]);

        return ['ok' => true];
    }

    /**
     * Polegar para cima/baixo na badge. Os dados gravados são recalculados no servidor a partir do andamento
     * (o que o usuário viu), sem confiar no corpo da requisição; um voto por usuário e andamento.
     */
    public function suggestionFeedback(string $id, string $movementId, string $vote): array
    {
        $alert = $this->own($id);
        if (! in_array($movementId, $alert->movementIds, true)) {
            throw Errors::notFound();
        }
        [$row] = $this->movementSuggestions->decorate([$alert->toArray()], false);
        $suggestion = null;
        foreach ($row['hearingSuggestions'] ?? [] as $item) {
            if ($item['movementId'] === $movementId) {
                $suggestion = $item;
                break;
            }
        }
        $this->recordVote($suggestion, $movementId, $vote, $alert->id);
        $this->events->publish(Ctx::userId(), 'alert.updated', ['id' => $id]);

        return ['ok' => true, 'vote' => $vote];
    }

    /** Desfaz o voto manual do usuário (a aplicação pela badge continua registrada). */
    public function removeSuggestionFeedback(string $id, string $movementId): array
    {
        $alert = $this->own($id);
        if (! in_array($movementId, $alert->movementIds, true)) {
            throw Errors::notFound();
        }
        HearingSuggestionFeedback::query()->where('userId', Ctx::userId())->where('movementId', $movementId)->where('source', 'USER')->delete();
        $this->events->publish(Ctx::userId(), 'alert.updated', ['id' => $id]);

        return ['ok' => true];
    }

    /** Sugestões da lista de andamentos do processo: dispensam aviso e seguem a visibilidade do processo. */
    public function matterSuggestions(string $id): array
    {
        return ['items' => $this->movementSuggestions->forMatter($id)];
    }

    /** O voto vale para o andamento: ocultar aqui também oculta a sugestão no aviso, e vice-versa. */
    public function matterSuggestionFeedback(string $id, string $movementId, string $vote): array
    {
        $suggestion = null;
        foreach ($this->movementSuggestions->forMatter($id, false) as $item) {
            if ($item['movementId'] === $movementId) {
                $suggestion = $item;
                break;
            }
        }
        $this->recordVote($suggestion, $movementId, $vote);
        $this->events->publish(Ctx::userId(), 'alert.updated', ['movementId' => $movementId]);

        return ['ok' => true, 'vote' => $vote];
    }

    public function removeMatterSuggestionFeedback(string $id, string $movementId): array
    {
        $this->movementSuggestions->assertMovement($id, $movementId);
        HearingSuggestionFeedback::query()->where('userId', Ctx::userId())->where('movementId', $movementId)->where('source', 'USER')->delete();
        $this->events->publish(Ctx::userId(), 'alert.updated', ['movementId' => $movementId]);

        return ['ok' => true];
    }

    /** @param array<string, mixed>|null $suggestion */
    private function recordVote(?array $suggestion, string $movementId, string $vote, ?string $alertId = null): void
    {
        $movement = $suggestion ? Movement::query()->where('id', $movementId)->first(['id', 'contentHtml']) : null;
        if (! $suggestion || ! $movement) {
            throw Errors::notFound('Sugestão não encontrada. Atualize as notificações.', 'HEARING_SUGGESTION_NOT_FOUND');
        }
        $detection = array_diff_key($suggestion, array_flip(['activities', 'canApply', 'feedback', 'excerpt', 'movementId', 'action']));
        HearingFeedback::recordHearingFeedback(['tenantId' => Ctx::tenantId(), 'userId' => Ctx::userId(), 'movement' => $movement, 'detection' => $detection, 'action' => $suggestion['action'], 'vote' => $vote, 'source' => 'USER', 'alertId' => $alertId]);
    }
}
