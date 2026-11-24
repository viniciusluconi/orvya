<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "RgpsCalculation". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $createdById
 * @property string|null $matterId
 * @property string|null $contactId
 * @property string $kind
 * @property string $description
 * @property mixed $input
 * @property mixed $options
 * @property string $status
 * @property mixed|null $result
 * @property mixed $messages
 * @property string|null $errorCode
 * @property string|null $errorMessage
 * @property mixed $permalinks
 * @property mixed $pdfs
 * @property string|null $summaryLabel
 * @property string|null $summaryValue
 * @property string|null $runToken
 * @property \Illuminate\Support\Carbon|null $queuedAt
 * @property \Illuminate\Support\Carbon|null $computedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class RgpsCalculation extends Model
{
    protected $table = 'RgpsCalculation';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'input' => JsonValue::class,
        'options' => JsonValue::class,
        'result' => JsonValue::class,
        'messages' => JsonValue::class,
        'permalinks' => JsonValue::class,
        'pdfs' => JsonValue::class,
        'summaryValue' => DecimalValue::class,
        'queuedAt' => 'datetime',
        'computedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }

    public function createdBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'createdById', 'id');
    }

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }

    public function contact(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'contactId', 'id');
    }
}
