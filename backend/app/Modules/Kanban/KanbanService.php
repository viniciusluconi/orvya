<?php

namespace App\Modules\Kanban;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Activity;
use App\Models\KanbanBoard;
use App\Models\KanbanColumn;
use App\Modules\Activities\ActivitiesService;
use App\Modules\Activities\ActivityUtils;
use Closure;
use Illuminate\Database\Eloquent\Builder;

/** Gestão kanban (lógica de kanban.controller.ts). */
class KanbanService
{
    public function __construct(private ActivitiesService $activities, private AuditService $audit) {}

    private static function withColumns(): Builder
    {
        return KanbanBoard::query()->with(['columns' => static fn ($q) => $q->orderBy('position')]);
    }

    public function boards(): mixed
    {
        return self::withColumns()->orderBy('isDefault', 'desc')->orderBy('createdAt')->get();
    }

    /** @param list<array<string, mixed>> $cols */
    private static function checkColumns(array $cols): void
    {
        $seen = [];
        foreach ($cols as $i => $c) {
            if (isset($seen[$c['position']])) {
                throw Errors::field("columns.$i.position", 'Posição repetida');
            }
            $seen[$c['position']] = true;
        }
    }

    /** @param array{name: string, columns: list<array<string, mixed>>} $b */
    public function create(array $b): KanbanBoard
    {
        self::checkColumns($b['columns']);
        $board = Db::tx(static function () use ($b) {
            $board = KanbanBoard::query()->create(['name' => $b['name'], 'isDefault' => false]);
            foreach ($b['columns'] as $c) {
                KanbanColumn::query()->create(['boardId' => $board->id, 'name' => $c['name'], 'position' => $c['position'], 'mapsToStatus' => $c['mapsToStatus']]);
            }

            return $board->load(['columns' => static fn ($q) => $q->orderBy('position')]);
        });
        $this->audit->log(['action' => 'kanban.board.create', 'entity' => 'KanbanBoard', 'entityId' => $board->id, 'after' => ['name' => $board->name]]);

        return $board;
    }

    private function board(string $id): KanbanBoard
    {
        $board = self::withColumns()->where('id', $id)->first();
        if (! $board) {
            throw Errors::notFound('Quadro não encontrado.');
        }

        return $board;
    }

    public function get(string $id): KanbanBoard
    {
        return $this->board($id);
    }

    /** @param array{name: string, columns: list<array<string, mixed>>} $b */
    public function update(string $id, array $b): KanbanBoard
    {
        $board = $this->board($id);
        if ($board->isDefault) {
            throw Errors::forbidden('O quadro padrão não pode ser editado.');
        }
        self::checkColumns($b['columns']);
        $keep = [];
        foreach ($b['columns'] as $c) {
            if (Js::truthy($c['id'] ?? null)) {
                $keep[$c['id']] = true;
            }
        }
        $removed = $board->columns->filter(static fn ($c) => ! isset($keep[$c->id]));
        if ($removed->isNotEmpty()) {
            // Remover coluna tira do quadro atividades que o usuário pode não ver: é ação destrutiva, de administrador.
            if (! Permissions::can(Ctx::member(), 'admin.access')) {
                throw Errors::forbidden('Somente administradores podem remover colunas do quadro.');
            }
            $ids = $removed->pluck('id')->all();
            Activity::query()->whereIn('kanbanColumnId', $ids)->update(['kanbanColumnId' => null, 'kanbanBoardId' => null]);
            KanbanColumn::query()->whereIn('id', $ids)->delete();
        }
        $existing = $board->columns->pluck('id')->flip();
        foreach ($b['columns'] as $c) {
            $values = ['name' => $c['name'], 'position' => $c['position'], 'mapsToStatus' => $c['mapsToStatus']];
            if (Js::truthy($c['id'] ?? null) && isset($existing[$c['id']])) {
                KanbanColumn::query()->where('id', $c['id'])->update($values);
            } else {
                KanbanColumn::query()->create(['boardId' => $board->id] + $values);
            }
        }
        KanbanBoard::query()->where('id', $board->id)->update(['name' => $b['name']]);
        $this->audit->log(['action' => 'kanban.board.update', 'entity' => 'KanbanBoard', 'entityId' => $board->id, 'before' => ['name' => $board->name, 'columns' => $board->columns->pluck('name')->all()], 'after' => $b]);

        return $this->board($board->id);
    }

    public function remove(string $id): void
    {
        $board = $this->board($id);
        if ($board->isDefault) {
            throw Errors::forbidden('O quadro padrão não pode ser excluído.');
        }
        Activity::query()->where('kanbanBoardId', $board->id)->update(['kanbanBoardId' => null, 'kanbanColumnId' => null]);
        KanbanBoard::query()->where('id', $board->id)->delete();
        $this->audit->log(['action' => 'kanban.board.delete', 'entity' => 'KanbanBoard', 'entityId' => $board->id, 'before' => ['name' => $board->name]]);
    }

    /** @param array<string, mixed> $q */
    public function cards(string $id, string $colId, array $q): array
    {
        $col = KanbanColumn::query()->where('id', $colId)->where('boardId', $id)->first();
        if (! $col) {
            throw Errors::notFound('Coluna não encontrada.');
        }
        $m = Ctx::member();
        $where = $this->cardsWhere($q);
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = Activity::query()->with(ActivitiesService::listWith())->withCount(ActivitiesService::listCounts())
            ->where($where)->where('kanbanColumnId', $col->id)
            ->orderBy('kanbanPosition')->orderBy('createdAt')->orderBy('id')
            ->offset($offset)->limit($q['limit'] + 1)->get()->all();
        $total = Activity::query()->where($where)->where('kanbanColumnId', $col->id)->count();
        $page = Pagination::toPage($rows, $offset, $q['limit'], $total);
        $page['items'] = array_map(fn (Activity $r) => $this->activities->out($r) + ['permissions' => $this->activities->perms($m, $r)], $page['items']);

        return $page;
    }

    /** Mesmos filtros e permissões dos cartões, incluindo atividades sem data. @param array<string, mixed> $q */
    private function cardsWhere(array $q): Closure
    {
        $base = $this->activities->buildWhere(array_filter(['types' => $q['types'] ?? null, 'responsibleIds' => $q['responsibleIds'] ?? null, 'q' => $q['q'] ?? null], static fn ($v) => $v !== null), Ctx::member());
        $from = isset($q['from']) ? substr($q['from'], 0, 10) : null;
        $to = isset($q['to']) ? substr($q['to'], 0, 10) : null;

        return static function ($w) use ($base, $from, $to) {
            $w->where($base);
            if (Js::truthy($from) || Js::truthy($to)) {
                $w->where(static function ($or) use ($from, $to) {
                    $or->whereNull('dueDate')->orWhere(static function ($range) use ($from, $to) {
                        if (Js::truthy($from)) {
                            $range->where('dueDate', '>=', ActivityUtils::pureDate($from));
                        }
                        if (Js::truthy($to)) {
                            $range->where('dueDate', '<=', ActivityUtils::pureDate($to));
                        }
                    });
                });
            }
        };
    }

    /** @param array<string, mixed> $q */
    public function summary(string $id, array $q): array
    {
        $board = $this->board($id);
        $where = $this->cardsWhere($q);
        $columns = $board->columns->pluck('id')->all();
        $base = static fn () => Activity::query()->where($where)->whereIn('kanbanColumnId', $columns);
        $overdue = $this->activities->buildWhere(['status' => 'OVERDUE'], Ctx::member());

        return [
            'total' => $base()->count(),
            'open' => $base()->where('status', 'OPEN')->count(),
            'done' => $base()->where('status', 'DONE')->count(),
            'overdue' => $base()->where($overdue)->count(),
        ];
    }

    /** @param array{columnId: string, position: int} $b */
    public function move(string $activityId, array $b): array
    {
        return $this->activities->moveCard($activityId, $b['columnId'], $b['position']);
    }
}
