<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "PublicCollection". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $source
 * @property string $numberDigits
 * @property mixed $payload
 * @property \Illuminate\Support\Carbon $collectedAt
 * @property \Illuminate\Support\Carbon $expiresAt
 */
class PublicCollection extends Model
{
    protected $table = 'PublicCollection';

    public $timestamps = false;

    protected $casts = [
        'payload' => JsonValue::class,
        'collectedAt' => 'datetime',
        'expiresAt' => 'datetime',
    ];
}
