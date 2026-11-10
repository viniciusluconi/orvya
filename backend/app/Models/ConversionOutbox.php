<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ConversionOutbox". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $eventName
 * @property \Illuminate\Support\Carbon $occurredAt
 * @property string|null $value
 * @property string|null $currency
 * @property string|null $transactionId
 * @property string $status
 * @property int $attempts
 * @property \Illuminate\Support\Carbon|null $attemptedAt
 * @property \Illuminate\Support\Carbon|null $acceptedAt
 * @property \Illuminate\Support\Carbon|null $metaConfirmedAt
 * @property string|null $lastError
 */
class ConversionOutbox extends Model
{
    protected $table = 'ConversionOutbox';

    public $timestamps = false;

    protected $casts = [
        'occurredAt' => 'datetime',
        'value' => DecimalValue::class,
        'attempts' => 'integer',
        'attemptedAt' => 'datetime',
        'acceptedAt' => 'datetime',
        'metaConfirmedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }
}
