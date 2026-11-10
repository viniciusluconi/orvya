<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "CouponRedemption". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $couponId
 * @property string $tenantId
 * @property string $planCode
 * @property string $cycle
 * @property string $originalValue
 * @property string $discountValue
 * @property string $finalValue
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon|null $releasedAt
 */
class CouponRedemption extends Model
{
    protected $table = 'CouponRedemption';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'originalValue' => DecimalValue::class,
        'discountValue' => DecimalValue::class,
        'finalValue' => DecimalValue::class,
        'createdAt' => 'datetime',
        'releasedAt' => 'datetime',
    ];

    public function coupon(): BelongsTo
    {
        return $this->belongsTo(Coupon::class, 'couponId', 'id');
    }

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }
}
