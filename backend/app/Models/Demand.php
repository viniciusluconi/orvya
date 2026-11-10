<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "Demand". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $matterId
 * @property string $subject
 * @property string $originalValue
 * @property \Illuminate\Support\Carbon $baseDate
 * @property string|null $indexCode
 * @property int|null $interestType
 * @property string|null $interestPct
 * @property int|null $penaltyType
 * @property string|null $penaltyPct
 * @property int|null $risk
 * @property string|null $provisionPct
 * @property string|null $correctedValue
 * @property \Illuminate\Support\Carbon|null $correctedAt
 */
class Demand extends Model
{
    protected $table = 'Demand';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'originalValue' => DecimalValue::class,
        'baseDate' => 'date',
        'interestType' => 'integer',
        'interestPct' => DecimalValue::class,
        'penaltyType' => 'integer',
        'penaltyPct' => DecimalValue::class,
        'risk' => 'integer',
        'provisionPct' => DecimalValue::class,
        'correctedValue' => DecimalValue::class,
        'correctedAt' => 'datetime',
    ];

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }
}
