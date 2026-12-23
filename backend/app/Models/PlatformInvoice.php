<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "PlatformInvoice". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $subscriptionId
 * @property string $tenantId
 * @property string $kind
 * @property string|null $cycle
 * @property string|null $description
 * @property string|null $externalReference
 * @property string|null $asaasPaymentId
 * @property string $value
 * @property string|null $netValue
 * @property string|null $receivedValue
 * @property \Illuminate\Support\Carbon $dueDate
 * @property \Illuminate\Support\Carbon|null $originalDueDate
 * @property string $status
 * @property string|null $billingType
 * @property string|null $invoiceUrl
 * @property string|null $bankSlipUrl
 * @property string|null $pixQrCode
 * @property string|null $identificationField
 * @property \Illuminate\Support\Carbon|null $pixExpiresAt
 * @property string $refundedValue
 * @property string|null $asaasRawStatus
 * @property string|null $failureReason
 * @property \Illuminate\Support\Carbon|null $viewedAt
 * @property \Illuminate\Support\Carbon|null $canceledAt
 * @property string|null $receivedInCashById
 * @property \Illuminate\Support\Carbon|null $lastEventAt
 * @property \Illuminate\Support\Carbon|null $paidAt
 * @property \Illuminate\Support\Carbon|null $reconciledAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property mixed|null $origin
 */
class PlatformInvoice extends Model
{
    protected $table = 'PlatformInvoice';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'value' => DecimalValue::class,
        'netValue' => DecimalValue::class,
        'receivedValue' => DecimalValue::class,
        'dueDate' => 'datetime',
        'originalDueDate' => 'datetime',
        'pixExpiresAt' => 'datetime',
        'refundedValue' => DecimalValue::class,
        'viewedAt' => 'datetime',
        'canceledAt' => 'datetime',
        'lastEventAt' => 'datetime',
        'paidAt' => 'datetime',
        'reconciledAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'origin' => JsonValue::class,
    ];

    public function subscription(): BelongsTo
    {
        return $this->belongsTo(Subscription::class, 'subscriptionId', 'id');
    }
}
