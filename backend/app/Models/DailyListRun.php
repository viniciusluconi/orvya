<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Model;

/**
 * Tabela "DailyListRun". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property \Illuminate\Support\Carbon $day
 * @property string $status
 * @property string $bytes
 * @property int $records
 * @property int $matched
 * @property int|null $rssMb
 * @property string|null $error
 * @property \Illuminate\Support\Carbon $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 */
class DailyListRun extends Model
{
    protected $table = 'DailyListRun';

    protected $primaryKey = 'day';

    public $timestamps = false;

    protected $casts = [
        'day' => 'date',
        'bytes' => BigIntString::class,
        'records' => 'integer',
        'matched' => 'integer',
        'rssMb' => 'integer',
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
    ];
}
