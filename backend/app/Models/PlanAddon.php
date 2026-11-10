<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "PlanAddon". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $planId
 * @property string $type
 * @property int $included
 * @property int $maxQuantity
 * @property string $unitPrice
 */
class PlanAddon extends Model
{
    protected $table = 'PlanAddon';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'included' => 'integer',
        'maxQuantity' => 'integer',
        'unitPrice' => DecimalValue::class,
    ];

    public function plan(): BelongsTo
    {
        return $this->belongsTo(Plan::class, 'planId', 'id');
    }
}
