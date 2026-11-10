<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Coupon". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $code
 * @property string|null $description
 * @property string $discountType
 * @property string $discountValue
 * @property \Illuminate\Support\Carbon|null $validFrom
 * @property \Illuminate\Support\Carbon|null $validUntil
 * @property int|null $maxRedemptions
 * @property int $redeemedCount
 * @property array $planCodes
 * @property array $cycles
 * @property bool $isActive
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class Coupon extends Model
{
    protected $table = 'Coupon';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'discountValue' => DecimalValue::class,
        'validFrom' => 'datetime',
        'validUntil' => 'datetime',
        'maxRedemptions' => 'integer',
        'redeemedCount' => 'integer',
        'planCodes' => PgArray::class,
        'cycles' => PgArray::class,
        'isActive' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function redemptions(): HasMany
    {
        return $this->hasMany(CouponRedemption::class, 'couponId', 'id');
    }
}
