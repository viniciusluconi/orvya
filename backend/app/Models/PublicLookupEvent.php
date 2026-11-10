<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "PublicLookupEvent". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $court
 * @property string $kind
 * @property string $outcome
 * @property string|null $errorCode
 * @property string|null $message
 * @property int $durationMs
 * @property string $captcha
 * @property string|null $fallback
 * @property int|null $fallbackMs
 * @property int|null $movements
 * @property string|null $tenantId
 * @property string|null $numberDigits
 * @property int $httpRequests
 * @property string|null $grade
 * @property \Illuminate\Support\Carbon $createdAt
 */
class PublicLookupEvent extends Model
{
    protected $table = 'PublicLookupEvent';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'durationMs' => 'integer',
        'fallbackMs' => 'integer',
        'movements' => 'integer',
        'httpRequests' => 'integer',
        'createdAt' => 'datetime',
    ];
}
