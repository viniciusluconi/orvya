<?php

namespace App\Core\Database;

use App\Core\Context\Ctx;
use DateTimeInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model as Eloquent;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * Base dos models gerados a partir do schema.prisma.
 *
 * - `Model::query()` (conexão pgsql/orvya_app): filtra e preenche o tenantId do contexto e fica sujeito ao RLS,
 *   como `prisma.db` no original.
 * - `Model::admin()` (conexão admin/orvya_admin, BYPASSRLS): como `prisma.admin`.
 * - Insert e update usam RETURNING *: a instância reflete defaults e triggers do banco, como o retorno do Prisma.
 *
 * @phpstan-consistent-constructor
 */
abstract class Model extends Eloquent
{
    public $incrementing = false;

    public static $snakeAttributes = false;

    protected $keyType = 'string';

    protected $guarded = [];

    protected $dateFormat = 'Y-m-d H:i:s.v';

    protected static bool $tenantScoped = false;

    protected static ?string $idStrategy = null;

    /** @var list<string> */
    protected array $compositeKey = [];

    protected static function booted(): void
    {
        if (static::$tenantScoped) {
            static::addGlobalScope(new TenantScope);
        }
    }

    /** Consulta pelo papel administrativo (BYPASSRLS), sem filtro de escritório. */
    public static function admin(): Builder
    {
        return static::on('admin');
    }

    public static function isTenantScoped(): bool
    {
        return static::$tenantScoped;
    }

    protected function serializeDate(DateTimeInterface $date): string
    {
        return Carbon::instance($date)->utc()->format('Y-m-d\TH:i:s.v\Z');
    }

    /** Preenche id e tenantId como o Prisma faria. */
    protected function fillGenerated(): void
    {
        $key = $this->getKeyName();
        if (static::$idStrategy === 'cuid' && empty($this->attributes[$key])) {
            $this->attributes[$key] = Cuid::generate();
        }
        if (static::$tenantScoped && ! array_key_exists('tenantId', $this->attributes)
            && ! in_array($this->getConnectionName(), ['admin', 'owner'], true)) {
            $this->attributes['tenantId'] = Ctx::tenantId();
        }
    }

    protected function performInsert(Builder $query): bool
    {
        $this->fillGenerated();
        if ($this->fireModelEvent('creating') === false) {
            return false;
        }
        if ($this->usesTimestamps()) {
            $this->updateTimestamps();
        }
        $attributes = $this->getAttributesForInsert();
        if ($attributes === []) {
            return false;
        }
        $base = $query->getQuery();
        $sql = $base->getGrammar()->compileInsert($base, $attributes).' returning *';
        $row = $this->getConnection()->selectOne($sql, array_values($attributes));
        $this->setRawAttributes((array) $row, true);
        $this->exists = true;
        $this->wasRecentlyCreated = true;
        $this->fireModelEvent('created', false);

        return true;
    }

    protected function performUpdate(Builder $query): bool
    {
        if ($this->fireModelEvent('updating') === false) {
            return false;
        }
        if ($this->usesTimestamps()) {
            $this->updateTimestamps();
        }
        $dirty = $this->getDirtyForUpdate();
        if (count($dirty) > 0) {
            $this->setKeysForSaveQuery($query);
            $base = $query->getQuery();
            $sql = $base->getGrammar()->compileUpdate($base, $dirty).' returning *';
            $bindings = $base->getGrammar()->prepareBindingsForUpdate($base->getRawBindings(), $dirty);
            $this->syncChanges();
            $row = $this->getConnection()->selectOne($sql, $bindings);
            if ($row !== null) {
                $this->setRawAttributes((array) $row, true);
            }
            $this->fireModelEvent('updated', false);
        }

        return true;
    }

    protected function setKeysForSaveQuery($query)
    {
        if ($this->compositeKey === []) {
            return parent::setKeysForSaveQuery($query);
        }
        foreach ($this->compositeKey as $column) {
            $query->where($column, '=', $this->original[$column] ?? $this->getAttribute($column));
        }

        return $query;
    }

    protected function setKeysForSelectQuery($query)
    {
        return $this->setKeysForSaveQuery($query);
    }

    /**
     * Equivalente ao createMany do Prisma: aplica casts, gera ids e timestamps e insere em lotes.
     *
     * @param  list<array<string, mixed>>  $rows
     */
    public static function insertRows(array $rows, ?string $connection = null, bool $skipDuplicates = false): int
    {
        $count = 0;
        $groups = [];
        $now = Carbon::now();
        foreach ($rows as $row) {
            $model = new static;
            $model->setConnection($connection ?? $model->getConnectionName());
            $model->forceFill($row);
            $model->fillGenerated();
            if ($model->usesTimestamps()) {
                $created = $model->getCreatedAtColumn();
                $updated = $model->getUpdatedAtColumn();
                if ($created && ! array_key_exists($created, $row)) {
                    $model->setCreatedAt($now);
                }
                if ($updated && ! array_key_exists($updated, $row)) {
                    $model->setUpdatedAt($now);
                }
            }
            $attributes = $model->getAttributes();
            ksort($attributes);
            $groups[implode(',', array_keys($attributes))][] = $attributes;
        }
        $instance = new static;
        $instance->setConnection($connection ?? $instance->getConnectionName());
        foreach ($groups as $group) {
            foreach (array_chunk($group, 500) as $chunk) {
                $query = $instance->getConnection()->table($instance->getTable());
                $count += $skipDuplicates ? $query->insertOrIgnore($chunk) : ($query->insert($chunk) ? count($chunk) : 0);
            }
        }

        return $count;
    }

    /**
     * Upsert atômico por uma chave única, com retorno da linha resultante (como `upsert` do Prisma).
     * `$update` vazio mantém a linha existente sem alterá-la.
     *
     * @param  array<string, mixed>  $where  colunas da chave única
     * @param  array<string, mixed>  $create
     * @param  array<string, mixed>  $update
     */
    public static function upsertOne(array $where, array $create, array $update = [], ?string $connection = null): static
    {
        $model = new static;
        $model->setConnection($connection ?? $model->getConnectionName());
        $model->forceFill($where + $create);
        $model->fillGenerated();
        if ($model->usesTimestamps()) {
            $model->updateTimestamps();
        }
        $insert = $model->getAttributes();

        $changes = new static;
        $changes->setConnection($model->getConnectionName());
        $changes->forceFill($update);
        if ($update !== [] && $changes->usesTimestamps() && $changes->getUpdatedAtColumn()) {
            $changes->setUpdatedAt(Carbon::now());
        }
        $set = $changes->getAttributes();

        $connectionInstance = $model->getConnection();
        $grammar = $connectionInstance->getQueryGrammar();
        $table = $grammar->wrapTable($model->getTable());
        $columns = implode(', ', array_map([$grammar, 'wrap'], array_keys($insert)));
        $placeholders = implode(', ', array_fill(0, count($insert), '?'));
        $conflict = implode(', ', array_map([$grammar, 'wrap'], array_keys($where)));
        $bindings = array_values($insert);
        if ($set === []) {
            $first = $grammar->wrap(array_key_first($where));
            $action = "$first = EXCLUDED.$first";
        } else {
            $action = implode(', ', array_map(fn ($c) => $grammar->wrap($c).' = ?', array_keys($set)));
            array_push($bindings, ...array_values($set));
        }
        $row = $connectionInstance->selectOne("insert into $table ($columns) values ($placeholders) on conflict ($conflict) do update set $action returning *", $bindings);
        $result = (new static)->newInstance([], true);
        $result->setRawAttributes((array) $row, true);
        $result->setConnection($model->getConnectionName());

        return $result;
    }

    /** Nome da relação em camelCase, sem conversão automática para snake_case. */
    public static function relationKey(string $relation): string
    {
        return Str::camel($relation);
    }
}
