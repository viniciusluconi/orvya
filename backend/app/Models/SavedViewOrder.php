<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;

/**
 * Tabela "SavedViewOrder". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $userId
 * @property string $module
 * @property array $viewIds
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SavedViewOrder extends Model
{
    protected $table = 'SavedViewOrder';

    protected $primaryKey = 'tenantId';

    protected array $compositeKey = ['tenantId', 'userId', 'module'];

    protected static bool $tenantScoped = true;

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'viewIds' => PgArray::class,
        'updatedAt' => 'datetime',
    ];
}
