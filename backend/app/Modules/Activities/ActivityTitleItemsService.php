<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\ActivityTitleItem;
use Illuminate\Database\UniqueConstraintViolationException;

/** Títulos tabelados de tarefas, eventos, prazos e audiências (lógica de activity-title-items.controller.ts). */
class ActivityTitleItemsService
{
    public function __construct(private AuditService $audit) {}

    public function list(string $type): mixed
    {
        return ActivityTitleItem::query()->where('type', $type)->orderBy('name')->get();
    }

    /** @param array{name: string, defaultDescription?: ?string} $body */
    public function create(string $type, array $body): ActivityTitleItem
    {
        // Cadastro pelo modal disponível a quem pode criar a atividade; gestão restrita à Administração.
        $member = Ctx::member();
        if (! Permissions::can($member, 'admin.access') && ! Permissions::canCreateActivity($member, $type)) {
            throw Errors::forbidden();
        }
        $this->ensureUnique($type, $body['name']);
        $description = $body['defaultDescription'] ?? null;
        $item = $this->uniqueWrite(static fn () => ActivityTitleItem::query()->create(['tenantId' => Ctx::tenantId(), 'type' => $type, 'name' => $body['name'], 'defaultDescription' => Js::truthy($description) ? $description : null]));
        $this->audit->log(['action' => 'activityTitleItem.create', 'entity' => 'ActivityTitleItem', 'entityId' => $item->id, 'after' => $item]);

        return $item;
    }

    /** @param array{name: string, defaultDescription?: ?string} $body */
    public function update(string $type, string $id, array $body): ActivityTitleItem
    {
        $before = $this->find($type, $id)->toArray();
        $this->ensureUnique($type, $body['name'], $id);
        $data = ['name' => $body['name']];
        if (array_key_exists('defaultDescription', $body)) {
            $data['defaultDescription'] = Js::truthy($body['defaultDescription']) ? $body['defaultDescription'] : null;
        }
        $item = $this->uniqueWrite(static function () use ($id, $data) {
            $row = ActivityTitleItem::query()->findOrFail($id);
            $row->update($data);

            return $row;
        });
        $this->audit->log(['action' => 'activityTitleItem.update', 'entity' => 'ActivityTitleItem', 'entityId' => $id, 'before' => $before, 'after' => $item]);

        return $item;
    }

    public function remove(string $type, string $id): void
    {
        $before = $this->find($type, $id);
        ActivityTitleItem::query()->where('id', $id)->delete();
        $this->audit->log(['action' => 'activityTitleItem.delete', 'entity' => 'ActivityTitleItem', 'entityId' => $id, 'before' => $before]);
    }

    private function find(string $type, string $id): ActivityTitleItem
    {
        $item = ActivityTitleItem::query()->where('id', $id)->where('type', $type)->first();
        if (! $item) {
            throw Errors::notFound('Item não encontrado.');
        }

        return $item;
    }

    private function ensureUnique(string $type, string $name, ?string $exceptId = null): void
    {
        // `equals` + `mode: insensitive` do Prisma equivale a ILIKE, sem escapar curingas.
        $duplicate = ActivityTitleItem::query()->where('type', $type)->where('name', 'ilike', $name)
            ->when($exceptId, static fn ($q) => $q->where('id', '!=', $exceptId))->exists();
        if ($duplicate) {
            throw Errors::field('name', 'Já existe um item com este nome nesta tabela.');
        }
    }

    private function uniqueWrite(callable $write): ActivityTitleItem
    {
        try {
            return $write();
        } catch (UniqueConstraintViolationException) {
            throw Errors::field('name', 'Já existe um item com este nome nesta tabela.');
        }
    }
}
