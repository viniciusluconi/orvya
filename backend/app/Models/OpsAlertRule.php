<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "OpsAlertRule". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $serverId
 * @property string $name
 * @property string $metric
 * @property string $operator
 * @property float $threshold
 * @property int $forSeconds
 * @property string $severity
 * @property mixed|null $selector
 * @property string $channel
 * @property string $target
 * @property int $cooldownSeconds
 * @property \Illuminate\Support\Carbon|null $silencedUntil
 * @property string $state
 * @property \Illuminate\Support\Carbon|null $stateSince
 * @property \Illuminate\Support\Carbon|null $lastNotifiedAt
 * @property string|null $createdById
 * @property bool $isActive
 */
class OpsAlertRule extends Model
{
    protected $table = 'OpsAlertRule';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'threshold' => 'float',
        'forSeconds' => 'integer',
        'selector' => JsonValue::class,
        'cooldownSeconds' => 'integer',
        'silencedUntil' => 'datetime',
        'stateSince' => 'datetime',
        'lastNotifiedAt' => 'datetime',
        'isActive' => 'boolean',
    ];
}
