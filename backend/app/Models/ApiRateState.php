<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "ApiRateState". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $service
 * @property \Illuminate\Support\Carbon $nextAllowedAt
 * @property \Illuminate\Support\Carbon|null $pausedUntil
 * @property int $intervalMs
 * @property \Illuminate\Support\Carbon|null $reducedUntil
 * @property int|null $lastLimit
 * @property int|null $lastRemaining
 * @property \Illuminate\Support\Carbon|null $windowStartedAt
 * @property int $windowRequests
 * @property int $calmStreak
 * @property int|null $floorMs
 * @property \Illuminate\Support\Carbon|null $floorUntil
 * @property mixed $recentRefusals
 * @property int $rateLimitStreak
 * @property int $consecutiveFailures
 * @property \Illuminate\Support\Carbon|null $circuitOpenUntil
 * @property mixed $inFlight
 * @property \Illuminate\Support\Carbon|null $highWaitUntil
 * @property int|null $accessBlockedStatus
 * @property \Illuminate\Support\Carbon|null $accessBlockedAt
 * @property int $circuitGeneration
 * @property \Illuminate\Support\Carbon|null $lastResetAt
 * @property mixed $rateHeaders
 * @property mixed $recentRequests
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class ApiRateState extends Model
{
    protected $table = 'ApiRateState';

    protected $primaryKey = 'service';

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'nextAllowedAt' => 'datetime',
        'pausedUntil' => 'datetime',
        'intervalMs' => 'integer',
        'reducedUntil' => 'datetime',
        'lastLimit' => 'integer',
        'lastRemaining' => 'integer',
        'windowStartedAt' => 'datetime',
        'windowRequests' => 'integer',
        'calmStreak' => 'integer',
        'floorMs' => 'integer',
        'floorUntil' => 'datetime',
        'recentRefusals' => JsonValue::class,
        'rateLimitStreak' => 'integer',
        'consecutiveFailures' => 'integer',
        'circuitOpenUntil' => 'datetime',
        'inFlight' => JsonValue::class,
        'highWaitUntil' => 'datetime',
        'accessBlockedStatus' => 'integer',
        'accessBlockedAt' => 'datetime',
        'circuitGeneration' => 'integer',
        'lastResetAt' => 'datetime',
        'rateHeaders' => JsonValue::class,
        'recentRequests' => JsonValue::class,
        'updatedAt' => 'datetime',
    ];
}
