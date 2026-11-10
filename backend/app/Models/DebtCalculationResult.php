<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "DebtCalculationResult". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $calculationId
 * @property \Illuminate\Support\Carbon $computedAt
 * @property string $engineVersion
 * @property mixed $inputSnapshot
 * @property mixed $resultJson
 * @property mixed $indexVersions
 * @property string $grandTotal
 * @property string $grandTotalDisplay
 */
class DebtCalculationResult extends Model
{
    protected $table = 'DebtCalculationResult';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'computedAt' => 'datetime',
        'inputSnapshot' => JsonValue::class,
        'resultJson' => JsonValue::class,
        'indexVersions' => JsonValue::class,
    ];

    public function calculation(): BelongsTo
    {
        return $this->belongsTo(DebtCalculation::class, 'calculationId', 'id');
    }
}
