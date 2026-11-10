<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "OpsOperation". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $serverId
 * @property string $actorId
 * @property string $kind
 * @property string $target
 * @property mixed|null $params
 * @property string $status
 * @property string|null $output
 * @property string|null $idempotencyKey
 * @property string|null $agentJobId
 * @property string|null $confirmLevel
 * @property string|null $error
 * @property int|null $durationMs
 * @property \Illuminate\Support\Carbon|null $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class OpsOperation extends Model
{
    protected $table = 'OpsOperation';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'params' => JsonValue::class,
        'durationMs' => 'integer',
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
