<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "MonetaryIndexValueHistory". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $indexCode
 * @property \Illuminate\Support\Carbon $refDate
 * @property string|null $oldValue
 * @property string $newValue
 * @property int $seriesVersion
 * @property string|null $syncJobId
 * @property \Illuminate\Support\Carbon $changedAt
 */
class MonetaryIndexValueHistory extends Model
{
    protected $table = 'MonetaryIndexValueHistory';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'refDate' => 'date',
        'seriesVersion' => 'integer',
        'changedAt' => 'datetime',
    ];
}
