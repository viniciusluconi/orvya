<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "DebtCalculationItem". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $calculationId
 * @property int $seq
 * @property \Illuminate\Support\Carbon|null $date
 * @property string|null $value
 * @property \Illuminate\Support\Carbon|null $interestFrom
 * @property string $description
 * @property string $kind
 */
class DebtCalculationItem extends Model
{
    protected $table = 'DebtCalculationItem';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'seq' => 'integer',
        'date' => 'date',
        'value' => DecimalValue::class,
        'interestFrom' => 'date',
    ];

    public function calculation(): BelongsTo
    {
        return $this->belongsTo(DebtCalculation::class, 'calculationId', 'id');
    }
}
