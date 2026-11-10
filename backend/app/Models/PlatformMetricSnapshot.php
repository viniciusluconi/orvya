<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "PlatformMetricSnapshot". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property \Illuminate\Support\Carbon $date
 * @property string $mrr
 * @property int $payingTenants
 * @property int $trialTenants
 * @property int $pastDueTenants
 * @property int $suspendedTenants
 * @property int $canceledInDay
 * @property int $newTenants
 * @property string $newMrr
 * @property string $expansionMrr
 * @property string $contractionMrr
 * @property string $churnedMrr
 * @property string $receivedValue
 * @property string $overdueValue
 * @property mixed $byPlan
 */
class PlatformMetricSnapshot extends Model
{
    protected $table = 'PlatformMetricSnapshot';

    protected $primaryKey = 'date';

    public $timestamps = false;

    protected $casts = [
        'date' => 'date',
        'mrr' => DecimalValue::class,
        'payingTenants' => 'integer',
        'trialTenants' => 'integer',
        'pastDueTenants' => 'integer',
        'suspendedTenants' => 'integer',
        'canceledInDay' => 'integer',
        'newTenants' => 'integer',
        'newMrr' => DecimalValue::class,
        'expansionMrr' => DecimalValue::class,
        'contractionMrr' => DecimalValue::class,
        'churnedMrr' => DecimalValue::class,
        'receivedValue' => DecimalValue::class,
        'overdueValue' => DecimalValue::class,
        'byPlan' => JsonValue::class,
    ];
}
