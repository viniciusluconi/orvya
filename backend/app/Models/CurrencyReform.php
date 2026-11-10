<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "CurrencyReform". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property \Illuminate\Support\Carbon $startDate
 * @property string $fromCurrency
 * @property string $toCurrency
 * @property string $divisor
 */
class CurrencyReform extends Model
{
    protected $table = 'CurrencyReform';

    protected $primaryKey = 'startDate';

    public $timestamps = false;

    protected $casts = [
        'startDate' => 'date',
    ];
}
