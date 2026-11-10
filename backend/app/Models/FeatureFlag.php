<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "FeatureFlag". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $key
 * @property string|null $description
 * @property bool $enabledGlobal
 * @property mixed|null $tenantOverrides
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class FeatureFlag extends Model
{
    protected $table = 'FeatureFlag';

    protected $primaryKey = 'key';

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'enabledGlobal' => 'boolean',
        'tenantOverrides' => JsonValue::class,
        'updatedAt' => 'datetime',
    ];
}
