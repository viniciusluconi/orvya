<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainUsage". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $userId
 * @property string $feature
 * @property string $task
 * @property string $model
 * @property string $status
 * @property int $inputTokens
 * @property int $outputTokens
 * @property int $cacheReadTokens
 * @property int $cacheWriteTokens
 * @property string|null $route
 * @property string $costUsd
 * @property string $credits
 * @property string|null $error
 * @property \Illuminate\Support\Carbon $createdAt
 */
class CaptainUsage extends Model
{
    protected $table = 'CaptainUsage';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'inputTokens' => 'integer',
        'outputTokens' => 'integer',
        'cacheReadTokens' => 'integer',
        'cacheWriteTokens' => 'integer',
        'costUsd' => DecimalValue::class,
        'credits' => DecimalValue::class,
        'createdAt' => 'datetime',
    ];
}
