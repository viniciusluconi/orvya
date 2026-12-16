<?php

namespace App\Modules\SavedViews;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Shared\Permissions;
use App\Models\SavedView;
use App\Models\SavedViewOrder;
use App\Models\Team;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;

/**
 * Visões salvas das listas. A visão guarda só parâmetros da URL (filtros, colunas e ordenação): quem abre a visão de
 * um colega vê o que a própria permissão já mostra na lista, nada além. Cada pessoa cria, renomeia e apaga as
 * próprias visões; o administrador também apaga as do escritório e das equipes. A ordem das abas é de cada pessoa.
 */
class SavedViewsService
{
    /** Visões que a pessoa vê numa lista: as próprias, as das equipes dela e as do escritório. */
    private function visible(string $module): Builder
    {
        $member = Ctx::member();

        return SavedView::query()->where('module', $module)->where(static function ($q) use ($member) {
            $q->where('ownerId', $member->userId)
                ->orWhere('visibility', 'OFFICE')
                ->orWhere(static fn ($t) => $t->where('visibility', 'TEAM')->whereIn('teamId', $member->teamIds));
        });
    }

    private function isAdmin(): bool
    {
        return Permissions::can(Ctx::member(), 'admin.access');
    }

    /** @return array<string, mixed> */
    private function present(SavedView $v, array $owners, array $teams): array
    {
        $config = is_array($v->config) ? $v->config : [];

        return [
            'id' => $v->id,
            'module' => $v->module,
            'name' => $v->name,
            'visibility' => $v->visibility,
            'teamId' => $v->teamId,
            'teamName' => $v->teamId ? ($teams[$v->teamId] ?? null) : null,
            'ownerId' => $v->ownerId,
            'ownerName' => $owners[$v->ownerId] ?? null,
            'config' => ['params' => (object) ($config['params'] ?? [])],
            'canEdit' => $v->ownerId === Ctx::userId(),
            'canDelete' => $v->ownerId === Ctx::userId() || ($v->visibility !== 'PERSONAL' && $this->isAdmin()),
        ];
    }

    /** @param iterable<SavedView> $views */
    private function presentAll(iterable $views): array
    {
        $views = collect($views);
        $owners = User::admin()->whereIn('id', $views->pluck('ownerId')->unique()->values()->all())->pluck('name', 'id')->all();
        $teamIds = $views->pluck('teamId')->filter()->unique()->values()->all();
        $teams = $teamIds !== [] ? Team::query()->whereIn('id', $teamIds)->pluck('name', 'id')->all() : [];

        return $views->map(fn (SavedView $v) => $this->present($v, $owners, $teams))->values()->all();
    }

    /** Visões da lista, na ordem que a pessoa escolheu (as novas no fim, pela criação). */
    public function list(string $module): array
    {
        $views = $this->visible($module)->orderBy('createdAt')->orderBy('id')->get();
        $order = SavedViewOrder::query()->where('userId', Ctx::userId())->where('module', $module)->value('viewIds') ?? [];
        $position = array_flip(array_values($order));
        $sorted = $views->sortBy(static fn (SavedView $v, int $i) => [isset($position[$v->id]) ? 0 : 1, $position[$v->id] ?? $i])->values();

        return $this->presentAll($sorted);
    }

    /** Equipe da visão: só uma de que a pessoa faz parte (o administrador escolhe qualquer uma do escritório). */
    private function checkAudience(string $visibility, ?string $teamId): ?string
    {
        if ($visibility === 'OFFICE') {
            if (! $this->isAdmin()) {
                throw Errors::field('visibility', 'Só administradores compartilham com o escritório todo');
            }

            return null;
        }
        if ($visibility === 'TEAM') {
            $exists = $teamId && Team::query()->where('id', $teamId)->exists();
            if (! $exists || (! in_array($teamId, Ctx::member()->teamIds, true) && ! $this->isAdmin())) {
                throw Errors::field('teamId', 'Escolha uma equipe de que você faz parte');
            }

            return $teamId;
        }

        return null;
    }

    /** @param array{module: string, name: string, visibility: string, teamId?: ?string, config: array} $b */
    public function create(array $b): array
    {
        $teamId = $this->checkAudience($b['visibility'], $b['teamId'] ?? null);
        if (SavedView::query()->where('module', $b['module'])->where('ownerId', Ctx::userId())->count() >= Schemas::MAX_PER_USER) {
            throw Errors::rule('SAVED_VIEW_LIMIT', 'Você chegou ao limite de '.Schemas::MAX_PER_USER.' visões nesta lista. Apague uma para criar outra.');
        }
        $view = SavedView::query()->create([
            'tenantId' => Ctx::tenantId(), 'module' => $b['module'], 'name' => $b['name'], 'ownerId' => Ctx::userId(),
            'visibility' => $b['visibility'], 'teamId' => $teamId, 'config' => ['params' => (array) ($b['config']['params'] ?? [])],
        ]);

        return $this->presentAll([$view])[0];
    }

    private function find(string $id): SavedView
    {
        $member = Ctx::member();
        $view = SavedView::query()->where('id', $id)->where(static function ($q) use ($member) {
            $q->where('ownerId', $member->userId)
                ->orWhere('visibility', 'OFFICE')
                ->orWhere(static fn ($t) => $t->where('visibility', 'TEAM')->whereIn('teamId', $member->teamIds));
        })->first();
        if (! $view) {
            throw Errors::notFound('Visão não encontrada.');
        }

        return $view;
    }

    /** Só quem criou a visão muda o nome, os filtros ou quem a vê. */
    public function update(string $id, array $b): array
    {
        $view = $this->find($id);
        if ($view->ownerId !== Ctx::userId()) {
            throw Errors::forbidden('Só quem criou a visão pode alterá-la. Use "Duplicar" para ter a sua.');
        }
        $patch = [];
        if (isset($b['name'])) {
            $patch['name'] = $b['name'];
        }
        if (isset($b['visibility'])) {
            $patch['visibility'] = $b['visibility'];
            $patch['teamId'] = $this->checkAudience($b['visibility'], array_key_exists('teamId', $b) ? $b['teamId'] : $view->teamId);
        }
        if (isset($b['config'])) {
            $patch['config'] = ['params' => (array) ($b['config']['params'] ?? [])];
        }
        if ($patch !== []) {
            $view->update($patch);
        }

        return $this->presentAll([$view->refresh()])[0];
    }

    /** Cópia pessoal de qualquer visão que a pessoa vê. */
    public function duplicate(string $id): array
    {
        $view = $this->find($id);

        return $this->create([
            'module' => $view->module,
            'name' => mb_substr('Cópia de '.$view->name, 0, 40),
            'visibility' => 'PERSONAL',
            'teamId' => null,
            'config' => ['params' => (is_array($view->config) ? $view->config : [])['params'] ?? []],
        ]);
    }

    public function remove(string $id): void
    {
        $view = $this->find($id);
        if ($view->ownerId !== Ctx::userId() && ($view->visibility === 'PERSONAL' || ! $this->isAdmin())) {
            throw Errors::forbidden('Só quem criou a visão pode apagá-la.');
        }
        $view->delete();
    }

    /**
     * Grava a ordem das abas da pessoa. Ids de visões que ela não vê são ignorados.
     *
     * @param  list<string>  $ids
     * @return list<string>
     */
    public function order(string $module, array $ids): array
    {
        $known = $this->visible($module)->whereIn('id', $ids)->pluck('id')->flip();
        $ids = array_values(array_unique(array_filter($ids, static fn ($id) => isset($known[$id]))));
        Db::tx(static fn () => Db::app()->insert(
            'INSERT INTO "SavedViewOrder" ("tenantId", "userId", "module", "viewIds", "updatedAt") VALUES (?, ?, ?, ?::text[], ?)
             ON CONFLICT ("tenantId", "userId", "module") DO UPDATE SET "viewIds" = EXCLUDED."viewIds", "updatedAt" = EXCLUDED."updatedAt"',
            [Ctx::tenantId(), Ctx::userId(), $module, Db::arrayParam($ids), Carbon::now()],
        ));

        return $ids;
    }
}
