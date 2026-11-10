<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "PlanPrice". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $planId
 * @property string $cycle
 * @property string $value
 * @property string|null $promoValue
 * @property \Illuminate\Support\Carbon|null $promoEndsAt
 */
class PlanPrice extends Model
{
    protected $table = 'PlanPrice';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'value' => DecimalValue::class,
        'promoValue' => DecimalValue::class,
        'promoEndsAt' => 'datetime',
    ];

    public function plan(): BelongsTo
    {
        return $this->belongsTo(Plan::class, 'planId', 'id');
    }
}
