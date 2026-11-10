<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "ServiceHeartbeat". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $service
 * @property \Illuminate\Support\Carbon $lastSeenAt
 * @property bool $ok
 * @property string|null $message
 * @property mixed|null $details
 */
class ServiceHeartbeat extends Model
{
    protected $table = 'ServiceHeartbeat';

    protected $primaryKey = 'service';

    public $timestamps = false;

    protected $casts = [
        'lastSeenAt' => 'datetime',
        'ok' => 'boolean',
        'details' => JsonValue::class,
    ];
}
