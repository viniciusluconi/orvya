<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

/**
 * Tabela "Tenant". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $slug
 * @property string $name
 * @property string|null $document
 * @property string|null $oabNumber
 * @property string|null $ccm
 * @property string|null $email
 * @property string|null $phone
 * @property string|null $website
 * @property mixed|null $address
 * @property array $practiceAreas
 * @property string $status
 * @property \Illuminate\Support\Carbon|null $trialEndsAt
 * @property \Illuminate\Support\Carbon|null $suspendedAt
 * @property string|null $suspendedReason
 * @property string $timezone
 * @property string $storageUsedBytes
 * @property string|null $ownerUserId
 * @property string|null $internalNotes
 * @property mixed|null $customLimits
 * @property \Illuminate\Support\Carbon|null $dunningPausedUntil
 * @property \Illuminate\Support\Carbon|null $canceledAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 * @property string|null $deletedById
 * @property string|null $deletionReason
 * @property \Illuminate\Support\Carbon|null $purgeScheduledAt
 * @property \Illuminate\Support\Carbon|null $purgedAt
 * @property string|null $logoKey
 * @property bool $deadlineRecessSuspension
 * @property bool $aiAnalysisEnabled
 */
class Tenant extends Model
{
    protected $table = 'Tenant';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'address' => JsonValue::class,
        'practiceAreas' => PgArray::class,
        'trialEndsAt' => 'datetime',
        'suspendedAt' => 'datetime',
        'storageUsedBytes' => BigIntString::class,
        'customLimits' => JsonValue::class,
        'dunningPausedUntil' => 'datetime',
        'canceledAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'deletedAt' => 'datetime',
        'purgeScheduledAt' => 'datetime',
        'purgedAt' => 'datetime',
        'deadlineRecessSuspension' => 'boolean',
        'aiAnalysisEnabled' => 'boolean',
    ];

    public function debtCalculations(): HasMany
    {
        return $this->hasMany(DebtCalculation::class, 'tenantId', 'id');
    }

    public function rgpsCalculations(): HasMany
    {
        return $this->hasMany(RgpsCalculation::class, 'tenantId', 'id');
    }

    public function aiAnalyses(): HasMany
    {
        return $this->hasMany(AiAnalysis::class, 'tenantId', 'id');
    }

    public function aiCreditBuckets(): HasMany
    {
        return $this->hasMany(AiCreditBucket::class, 'tenantId', 'id');
    }

    public function aiCreditMovements(): HasMany
    {
        return $this->hasMany(AiCreditMovement::class, 'tenantId', 'id');
    }

    public function memberships(): HasMany
    {
        return $this->hasMany(Membership::class, 'tenantId', 'id');
    }

    public function subscription(): HasOne
    {
        return $this->hasOne(Subscription::class, 'tenantId', 'id');
    }

    public function couponRedemptions(): HasMany
    {
        return $this->hasMany(CouponRedemption::class, 'tenantId', 'id');
    }

    public function billingSettings(): HasOne
    {
        return $this->hasOne(OfficeBillingSettings::class, 'tenantId', 'id');
    }
}
