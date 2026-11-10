<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "FinancialEntry". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $direction
 * @property string $kind
 * @property bool $settled
 * @property \Illuminate\Support\Carbon $dueDate
 * @property \Illuminate\Support\Carbon|null $settledAt
 * @property string|null $counterpartId
 * @property string $description
 * @property string $value
 * @property string|null $documentNumber
 * @property array $attachmentKeys
 * @property string $categoryId
 * @property string|null $costCenterId
 * @property string $accountId
 * @property string|null $matterId
 * @property bool $recurringMonthly
 * @property string|null $recurrenceGroupId
 * @property string|null $transferId
 * @property string|null $billId
 * @property string|null $chargeProvider
 * @property string|null $chargeExternalId
 * @property string|null $boletoUrl
 * @property string|null $pixPayload
 * @property string|null $chargeStatus
 * @property string|null $chargeBillingType
 * @property string|null $chargeUrl
 * @property string|null $identificationField
 * @property \Illuminate\Support\Carbon|null $pixExpiresAt
 * @property string|null $chargePaidValue
 * @property string|null $chargeNetValue
 * @property \Illuminate\Support\Carbon|null $chargeLastEventAt
 * @property string $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 */
class FinancialEntry extends Model
{
    protected $table = 'FinancialEntry';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'settled' => 'boolean',
        'dueDate' => 'date',
        'settledAt' => 'date',
        'value' => DecimalValue::class,
        'attachmentKeys' => PgArray::class,
        'recurringMonthly' => 'boolean',
        'pixExpiresAt' => 'datetime',
        'chargePaidValue' => DecimalValue::class,
        'chargeNetValue' => DecimalValue::class,
        'chargeLastEventAt' => 'datetime',
        'createdAt' => 'datetime',
        'deletedAt' => 'datetime',
    ];

    public function counterpart(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'counterpartId', 'id');
    }

    public function category(): BelongsTo
    {
        return $this->belongsTo(FinancialCategory::class, 'categoryId', 'id');
    }

    public function costCenter(): BelongsTo
    {
        return $this->belongsTo(CostCenter::class, 'costCenterId', 'id');
    }

    public function account(): BelongsTo
    {
        return $this->belongsTo(FinancialAccount::class, 'accountId', 'id');
    }

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }
}
