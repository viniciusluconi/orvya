<?php

namespace App\Core\Database;

use App\Core\Context\Ctx;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model as EloquentModel;
use Illuminate\Database\Eloquent\Scope;

/** Filtro por escritório na camada de aplicação, somado ao RLS do banco (defesa em profundidade). */
class TenantScope implements Scope
{
    public function apply(Builder $builder, EloquentModel $model): void
    {
        if (in_array($model->getConnectionName(), ['admin', 'owner'], true)) {
            return;
        }
        $builder->where($model->qualifyColumn('tenantId'), Ctx::tenantId());
    }
}
