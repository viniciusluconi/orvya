<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ModuleReview". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $targetKey
 * @property string $status
 * @property string|null $summary
 * @property mixed|null $findings
 * @property mixed|null $changedFiles
 * @property mixed|null $checks
 * @property string|null $log
 * @property mixed|null $usage
 * @property string|null $model
 * @property string|null $effort
 * @property string|null $mode
 * @property string|null $requestedById
 * @property bool $cancelRequested
 * @property \Illuminate\Support\Carbon $queuedAt
 * @property \Illuminate\Support\Carbon|null $heartbeatAt
 * @property \Illuminate\Support\Carbon|null $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class ModuleReview extends Model
{
    protected $table = 'ModuleReview';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'findings' => JsonValue::class,
        'changedFiles' => JsonValue::class,
        'checks' => JsonValue::class,
        'usage' => JsonValue::class,
        'cancelRequested' => 'boolean',
        'queuedAt' => 'datetime',
        'heartbeatAt' => 'datetime',
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function requestedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'requestedById', 'id');
    }
}
