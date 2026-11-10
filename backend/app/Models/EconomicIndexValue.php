<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;

/**
 * Tabela "EconomicIndexValue". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $indexCode
 * @property \Illuminate\Support\Carbon $month
 * @property string $value
 */
class EconomicIndexValue extends Model
{
    protected $table = 'EconomicIndexValue';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'month' => 'date',
        'value' => DecimalValue::class,
    ];
}
