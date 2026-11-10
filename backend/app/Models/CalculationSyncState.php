<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CalculationSyncState". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $key
 * @property mixed $value
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CalculationSyncState extends Model
{
    protected $table = 'CalculationSyncState';

    protected $primaryKey = 'key';

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'value' => JsonValue::class,
        'updatedAt' => 'datetime',
    ];
}
