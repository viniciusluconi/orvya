<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "ApiRateMetric". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $service
 * @property \Illuminate\Support\Carbon $minute
 * @property int $requests
 * @property int $rateLimited
 * @property int $failures
 * @property int $totalMs
 * @property int $responses
 * @property mixed $statusCounts
 * @property int $retries
 * @property int $timeouts
 * @property int $circuitOpened
 * @property int $circuitClosed
 * @property int $cacheHits
 * @property int $cacheMisses
 * @property int $coalesced
 */
class ApiRateMetric extends Model
{
    protected $table = 'ApiRateMetric';

    protected $primaryKey = 'service';

    protected array $compositeKey = ['service', 'minute'];

    public $timestamps = false;

    protected $casts = [
        'minute' => 'datetime',
        'requests' => 'integer',
        'rateLimited' => 'integer',
        'failures' => 'integer',
        'totalMs' => 'integer',
        'responses' => 'integer',
        'statusCounts' => JsonValue::class,
        'retries' => 'integer',
        'timeouts' => 'integer',
        'circuitOpened' => 'integer',
        'circuitClosed' => 'integer',
        'cacheHits' => 'integer',
        'cacheMisses' => 'integer',
        'coalesced' => 'integer',
    ];
}
