<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "OpsAlertEvent". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $ruleId
 * @property string|null $serverId
 * @property string $fromState
 * @property string $toState
 * @property float|null $value
 * @property bool $notified
 * @property \Illuminate\Support\Carbon $createdAt
 */
class OpsAlertEvent extends Model
{
    protected $table = 'OpsAlertEvent';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'value' => 'float',
        'notified' => 'boolean',
        'createdAt' => 'datetime',
    ];
}
