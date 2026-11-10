<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptchaSolve". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $collectionId
 * @property string|null $court
 * @property string $kind
 * @property string|null $purpose
 * @property string $status
 * @property string|null $errorCode
 * @property string|null $costUsd
 * @property int $durationMs
 * @property string|null $taskId
 * @property \Illuminate\Support\Carbon $createdAt
 */
class CaptchaSolve extends Model
{
    protected $table = 'CaptchaSolve';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'costUsd' => DecimalValue::class,
        'durationMs' => 'integer',
        'createdAt' => 'datetime',
    ];
}
