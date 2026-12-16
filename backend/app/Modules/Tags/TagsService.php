<?php

namespace App\Modules\Tags;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Tag;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\MatterAccess;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\UniqueConstraintViolationException;

/**
 * Etiquetas do escritório. O cadastro (nome e cor) é das Configurações; a aplicação vale para quem vê o registro: a
 * etiqueta organiza a lista e não muda o conteúdo do contato, do processo ou do atendimento. As etiquetas aplicadas
 * ficam em `tagIds` no próprio registro.
 */
class TagsService
{
    /** Tabela de cada registro etiquetável. */
    private const TABLES = ['CONTACT' => 'Contact', 'MATTER' => 'Matter', 'CONSULTATION' => 'Consultation'];

    public function __construct(private AuditService $audit, private MatterAccess $matters) {}

    /** @return list<array<string, mixed>> */
    public function list(): array
    {
        $tags = Tag::query()->orderByRaw('lower(name)')->orderBy('id')->get(['id', 'name', 'color']);
        $counts = [];
        // Uso de cada etiqueta, para a tela de cadastro (só administradores).
        if (Permissions::can(Ctx::member(), 'admin.access') && $tags->isNotEmpty()) {
            foreach (self::TABLES as $entity => $table) {
                $rows = Db::tx(static fn () => Db::app()->select(
                    "SELECT t AS id, count(*) AS total FROM \"$table\", unnest(\"tagIds\") AS t WHERE \"tenantId\" = ? AND \"deletedAt\" IS NULL GROUP BY t",
                    [Ctx::tenantId()],
                ));
                foreach ($rows as $row) {
                    $counts[$row->id][$entity] = (int) $row->total;
                }
            }
        }

        return $tags->map(static fn (Tag $t) => [
            'id' => $t->id, 'name' => $t->name, 'color' => $t->color,
            'usage' => ['CONTACT' => $counts[$t->id]['CONTACT'] ?? 0, 'MATTER' => $counts[$t->id]['MATTER'] ?? 0, 'CONSULTATION' => $counts[$t->id]['CONSULTATION'] ?? 0],
        ])->all();
    }

    /** @param array{name: string, color: string} $b */
    public function create(array $b): Tag
    {
        if (Tag::query()->count() >= Schemas::MAX_TAGS) {
            throw Errors::rule('TAG_LIMIT', 'O escritório pode ter até '.Schemas::MAX_TAGS.' etiquetas.');
        }
        $this->ensureUnique($b['name']);
        $tag = $this->uniqueWrite(static fn () => Tag::query()->create(['tenantId' => Ctx::tenantId(), 'name' => $b['name'], 'color' => $b['color']]));
        $this->audit->log(['action' => 'tag.create', 'entity' => 'Tag', 'entityId' => $tag->id, 'after' => ['name' => $tag->name, 'color' => $tag->color]]);

        return $tag;
    }

    /** @param array{name: string, color: string} $b */
    public function update(string $id, array $b): Tag
    {
        $tag = $this->find($id);
        $before = ['name' => $tag->name, 'color' => $tag->color];
        $this->ensureUnique($b['name'], $id);
        $this->uniqueWrite(static fn () => tap($tag)->update(['name' => $b['name'], 'color' => $b['color']]));
        $this->audit->log(['action' => 'tag.update', 'entity' => 'Tag', 'entityId' => $id, 'before' => $before, 'after' => ['name' => $tag->name, 'color' => $tag->color]]);

        return $tag;
    }

    /**
     * Exclui a etiqueta e a tira de todos os registros, na mesma transação. A trava da etiqueta vem antes da limpeza:
     * quem a está aplicando (`FOR SHARE` em `validTags`) termina antes, e quem chega depois já não a encontra.
     */
    public function remove(string $id): void
    {
        $tag = $this->find($id);
        $tenantId = Ctx::tenantId();
        Db::tx(static function () use ($id, $tenantId) {
            Tag::query()->where('id', $id)->lockForUpdate()->first(['id']);
            foreach (self::TABLES as $table) {
                Db::app()->update("UPDATE \"$table\" SET \"tagIds\" = array_remove(\"tagIds\", ?) WHERE \"tenantId\" = ? AND ? = ANY(\"tagIds\")", [$id, $tenantId, $id]);
            }
            Tag::query()->where('id', $id)->delete();
        });
        $this->audit->log(['action' => 'tag.delete', 'entity' => 'Tag', 'entityId' => $id, 'before' => ['name' => $tag->name, 'color' => $tag->color]]);
    }

    /**
     * Etiquetas exatas de um registro (chips da ficha). Devolve a lista gravada.
     *
     * @param  list<string>  $tagIds
     * @return list<string>
     */
    public function assign(string $entity, string $id, array $tagIds): array
    {
        $row = $this->visible($entity)->where('id', $id)->first(['id', 'tagIds']);
        if (! $row) {
            throw Errors::notFound(self::notFound($entity));
        }
        $tagIds = Db::tx(function () use ($entity, $id, $tagIds) {
            $tagIds = $this->validTags($tagIds);
            $this->save($entity, $id, $tagIds);

            return $tagIds;
        });
        $this->audit->log(['action' => 'tags.assign', 'entity' => self::TABLES[$entity], 'entityId' => $id, 'before' => ['tagIds' => $row->tagIds ?? []], 'after' => ['tagIds' => $tagIds]]);

        return $tagIds;
    }

    /**
     * "Etiquetar" em lote. Registros que o usuário não vê, ou que passariam do limite de etiquetas, voltam em `failed`
     * e não impedem os demais.
     *
     * @param  array{entity: string, ids: list<string>, tagIds: list<string>, mode: string}  $b
     * @return array{updated: list<string>, failed: list<array{id: string, message: string}>}
     */
    public function apply(array $b): array
    {
        $entity = $b['entity'];
        $ids = array_values(array_unique($b['ids']));
        $updated = [];
        $failed = [];
        $tagIds = [];
        Db::tx(function () use ($ids, $b, $entity, &$tagIds, &$updated, &$failed) {
            $tagIds = $this->validTags($b['tagIds']);
            // Lê e trava os registros dentro da transação (em ordem de id, sem impasse entre lotes): outro "Etiquetar"
            // no mesmo registro espera este terminar e parte das etiquetas já gravadas, sem desfazer uma a outra.
            $rows = $this->visible($entity)->whereIn('id', $ids)->orderBy('id')->lockForUpdate()->get(['id', 'tagIds'])->keyBy('id');
            foreach ($ids as $id) {
                $row = $rows[$id] ?? null;
                if (! $row) {
                    $failed[] = ['id' => $id, 'message' => self::notFound($entity)];

                    continue;
                }
                $current = array_values($row->tagIds ?? []);
                $next = $b['mode'] === 'REMOVE'
                    ? array_values(array_diff($current, $tagIds))
                    : array_values(array_unique([...$current, ...$tagIds]));
                if (count($next) > Schemas::MAX_PER_RECORD) {
                    $failed[] = ['id' => $id, 'message' => 'Máximo de '.Schemas::MAX_PER_RECORD.' etiquetas por registro.'];

                    continue;
                }
                if ($next !== $current) {
                    $this->save($entity, $id, $next);
                }
                $updated[] = $id;
            }
        });
        if ($updated !== []) {
            $this->audit->log(['action' => 'tags.apply', 'entity' => self::TABLES[$entity], 'after' => ['ids' => $updated, 'tagIds' => $tagIds, 'mode' => $b['mode']]]);
        }

        return ['updated' => $updated, 'failed' => $failed];
    }

    /**
     * Etiquetas dos registros listados, no formato das listas (`[{id, name, color}]`), na ordem de aplicação.
     *
     * @param  iterable<list<string>|null>  $lists
     * @return array<string, array{id: string, name: string, color: string}>
     */
    public static function lookup(iterable $lists): array
    {
        $ids = [];
        foreach ($lists as $list) {
            foreach ($list ?? [] as $id) {
                $ids[$id] = true;
            }
        }
        if ($ids === []) {
            return [];
        }

        return Tag::query()->whereIn('id', array_keys($ids))->get(['id', 'name', 'color'])
            ->mapWithKeys(static fn (Tag $t) => [$t->id => ['id' => $t->id, 'name' => $t->name, 'color' => $t->color]])->all();
    }

    /**
     * @param  list<string>|null  $tagIds
     * @param  array<string, array{id: string, name: string, color: string}>  $lookup
     * @return list<array{id: string, name: string, color: string}>
     */
    public static function present(?array $tagIds, array $lookup): array
    {
        return array_values(array_filter(array_map(static fn ($id) => $lookup[$id] ?? null, $tagIds ?? [])));
    }

    /** Filtro das listas: o registro tem ao menos uma das etiquetas. @param list<string> $tagIds */
    public static function filter(Builder|\Illuminate\Database\Query\Builder $q, array $tagIds): void
    {
        if ($tagIds !== []) {
            $q->whereRaw('"tagIds" && ?::text[]', [Db::arrayParam(array_values($tagIds))]);
        }
    }

    /** @param list<string> $tagIds @return list<string> */
    private function validTags(array $tagIds): array
    {
        $tagIds = array_values(array_unique($tagIds));
        // Chamada dentro da transação de gravação: `FOR SHARE` segura as etiquetas até o fim dela, e a exclusão
        // (`FOR UPDATE` em `remove`) espera. Sem isso, a etiqueta apagada no meio voltaria ao registro como órfã.
        if ($tagIds !== [] && count(Tag::query()->whereIn('id', $tagIds)->orderBy('id')->sharedLock()->pluck('id')) !== count($tagIds)) {
            throw Errors::field('tagIds', 'Etiqueta não encontrada');
        }

        return $tagIds;
    }

    /** Registros que o usuário vê, como nas listas. */
    private function visible(string $entity): Builder
    {
        $member = Ctx::member();

        return match ($entity) {
            'CONTACT' => Contact::query()->whereNull('deletedAt'),
            'MATTER' => Matter::query()->whereNull('deletedAt')->where($this->matters->visibilityWhere($member)),
            default => Consultation::query()->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($member)),
        };
    }

    /** @param list<string> $tagIds */
    private function save(string $entity, string $id, array $tagIds): void
    {
        $table = self::TABLES[$entity];
        Db::tx(static fn () => Db::app()->update(
            "UPDATE \"$table\" SET \"tagIds\" = ?::text[] WHERE id = ? AND \"tenantId\" = ?",
            [Db::arrayParam($tagIds), $id, Ctx::tenantId()],
        ));
    }

    private static function notFound(string $entity): string
    {
        return match ($entity) {
            'CONTACT' => 'Contato não encontrado.',
            'MATTER' => 'Processo não encontrado.',
            default => 'Atendimento não encontrado.',
        };
    }

    private function find(string $id): Tag
    {
        $tag = Tag::query()->where('id', $id)->first();
        if (! $tag) {
            throw Errors::notFound('Etiqueta não encontrada.');
        }

        return $tag;
    }

    private function ensureUnique(string $name, ?string $exceptId = null): void
    {
        $duplicate = Tag::query()->whereRaw('lower(name) = lower(?)', [$name])->when($exceptId, static fn ($q) => $q->where('id', '!=', $exceptId))->exists();
        if ($duplicate) {
            throw Errors::field('name', 'Já existe uma etiqueta com este nome.');
        }
    }

    private function uniqueWrite(callable $write): Tag
    {
        try {
            return $write();
        } catch (UniqueConstraintViolationException) {
            throw Errors::field('name', 'Já existe uma etiqueta com este nome.');
        }
    }
}
