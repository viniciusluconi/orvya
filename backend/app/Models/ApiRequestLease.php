<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "ApiRequestLease". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $key
 * @property string $service
 * @property string $token
 * @property \Illuminate\Support\Carbon $leaseUntil
 * @property mixed|null $result
 * @property \Illuminate\Support\Carbon $expiresAt
 */
class ApiRequestLease extends Model
{
    protected $table = 'ApiRequestLease';

    protected $primaryKey = 'key';

    public $timestamps = false;

    protected $casts = [
        'leaseUntil' => 'datetime',
        'result' => JsonValue::class,
        'expiresAt' => 'datetime',
    ];
}
