<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ServerMetric". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $serverId
 * @property \Illuminate\Support\Carbon $at
 * @property string $resolution
 * @property float $cpuPct
 * @property float|null $cpuPctMax
 * @property string $memUsed
 * @property string $memTotal
 * @property string|null $memAvailable
 * @property string|null $swapUsed
 * @property string|null $swapTotal
 * @property string $diskUsed
 * @property string $diskTotal
 * @property string $netRxBps
 * @property string $netTxBps
 * @property float $load1
 * @property float|null $load5
 * @property float|null $load15
 * @property mixed|null $details
 */
class ServerMetric extends Model
{
    protected $table = 'ServerMetric';

    public $timestamps = false;

    protected $casts = [
        'id' => BigIntString::class,
        'at' => 'datetime',
        'cpuPct' => 'float',
        'cpuPctMax' => 'float',
        'memUsed' => BigIntString::class,
        'memTotal' => BigIntString::class,
        'memAvailable' => BigIntString::class,
        'swapUsed' => BigIntString::class,
        'swapTotal' => BigIntString::class,
        'diskUsed' => BigIntString::class,
        'diskTotal' => BigIntString::class,
        'netRxBps' => BigIntString::class,
        'netTxBps' => BigIntString::class,
        'load1' => 'float',
        'load5' => 'float',
        'load15' => 'float',
        'details' => JsonValue::class,
    ];

    public function server(): BelongsTo
    {
        return $this->belongsTo(Server::class, 'serverId', 'id');
    }
}
