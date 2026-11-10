<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Model;

/**
 * Tabela "OpsHttpCheckResult". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $checkId
 * @property \Illuminate\Support\Carbon $at
 * @property bool $ok
 * @property int|null $status
 * @property int|null $latencyMs
 * @property int|null $tlsDaysLeft
 * @property string|null $error
 */
class OpsHttpCheckResult extends Model
{
    protected $table = 'OpsHttpCheckResult';

    public $timestamps = false;

    protected $casts = [
        'id' => BigIntString::class,
        'at' => 'datetime',
        'ok' => 'boolean',
        'status' => 'integer',
        'latencyMs' => 'integer',
        'tlsDaysLeft' => 'integer',
    ];
}
