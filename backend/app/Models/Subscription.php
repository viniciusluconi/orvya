<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Subscription". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $planId
 * @property string $cycle
 * @property string $status
 * @property \Illuminate\Support\Carbon|null $currentPeriodStart
 * @property \Illuminate\Support\Carbon|null $currentPeriodEnd
 * @property \Illuminate\Support\Carbon|null $cancelAt
 * @property string|null $asaasCustomerId
 * @property string|null $asaasSubscriptionId
 * @property string|null $billingType
 * @property mixed|null $addonsSnapshot
 * @property bool $isComplimentary
 * @property string|null $customPrice
 * @property string|null $contractedPrice
 * @property int $planVersion
 * @property string|null $pendingPlanId
 * @property string|null $pendingCycle
 * @property \Illuminate\Support\Carbon|null $pendingChangeAt
 * @property string|null $pendingPrice
 * @property string|null $pendingCustomPrice
 * @property \Illuminate\Support\Carbon|null $canceledAt
 * @property string|null $cancelReason
 * @property \Illuminate\Support\Carbon|null $pastDueSince
 * @property int $dunningStage
 * @property string|null $asaasStatus
 * @property \Illuminate\Support\Carbon|null $lastAsaasOpAt
 * @property \Illuminate\Support\Carbon|null $lastSyncedAt
 * @property mixed|null $billingCustomer
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class Subscription extends Model
{
    protected $table = 'Subscription';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'currentPeriodStart' => 'datetime',
        'currentPeriodEnd' => 'datetime',
        'cancelAt' => 'datetime',
        'addonsSnapshot' => JsonValue::class,
        'isComplimentary' => 'boolean',
        'customPrice' => DecimalValue::class,
        'contractedPrice' => DecimalValue::class,
        'planVersion' => 'integer',
        'pendingChangeAt' => 'datetime',
        'pendingPrice' => DecimalValue::class,
        'pendingCustomPrice' => DecimalValue::class,
        'canceledAt' => 'datetime',
        'pastDueSince' => 'datetime',
        'dunningStage' => 'integer',
        'lastAsaasOpAt' => 'datetime',
        'lastSyncedAt' => 'datetime',
        'billingCustomer' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }

    public function plan(): BelongsTo
    {
        return $this->belongsTo(Plan::class, 'planId', 'id');
    }

    public function invoices(): HasMany
    {
        return $this->hasMany(PlatformInvoice::class, 'subscriptionId', 'id');
    }
}
