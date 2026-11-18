<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Model;

/**
 * Tabela "MarketingSpend". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property \Illuminate\Support\Carbon $month
 * @property string $channel
 * @property string $amountCents
 * @property string|null $notes
 * @property string|null $updatedById
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class MarketingSpend extends Model
{
    protected $table = 'MarketingSpend';

    protected $primaryKey = 'month';

    protected array $compositeKey = ['month', 'channel'];

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'month' => 'date',
        'amountCents' => BigIntString::class,
        'updatedAt' => 'datetime',
    ];
}
