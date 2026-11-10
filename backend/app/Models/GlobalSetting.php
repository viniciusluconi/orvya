<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "GlobalSetting". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $key
 * @property mixed $value
 * @property string|null $updatedBy
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class GlobalSetting extends Model
{
    protected $table = 'GlobalSetting';

    protected $primaryKey = 'key';

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'value' => JsonValue::class,
        'updatedAt' => 'datetime',
    ];
}
