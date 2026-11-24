<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Model;

/**
 * Tabela "MarketingConversion". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $event
 * @property string $reference
 * @property string $destination
 * @property string|null $valueCents
 * @property string $currency
 * @property \Illuminate\Support\Carbon $occurredAt
 * @property string|null $clickKind
 * @property string|null $clickId
 * @property string $status
 * @property int $attempts
 * @property string|null $lastResponse
 * @property \Illuminate\Support\Carbon|null $sentAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $clickAt
 * @property \Illuminate\Support\Carbon|null $nextAttemptAt
 * @property string|null $requestId
 * @property \Illuminate\Support\Carbon|null $confirmedAt
 */
class MarketingConversion extends Model
{
    protected $table = 'MarketingConversion';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'valueCents' => BigIntString::class,
        'occurredAt' => 'datetime',
        'attempts' => 'integer',
        'sentAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'clickAt' => 'datetime',
        'nextAttemptAt' => 'datetime',
        'confirmedAt' => 'datetime',
    ];
}
