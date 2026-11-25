<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "AiAnalysis". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $kind
 * @property string $status
 * @property string|null $publicationId
 * @property string|null $matterId
 * @property string|null $movementId
 * @property string|null $documentId
 * @property string $inputHash
 * @property mixed $options
 * @property mixed|null $result
 * @property string|null $errorMessage
 * @property string $model
 * @property string $effort
 * @property int $inputTokens
 * @property int $outputTokens
 * @property int $cacheReadTokens
 * @property int $cacheWriteTokens
 * @property string $costUsd
 * @property int $creditsCharged
 * @property int|null $durationMs
 * @property string|null $requestedById
 * @property string|null $feedback
 * @property string|null $feedbackById
 * @property string|null $clientText
 * @property \Illuminate\Support\Carbon|null $publishedAt
 * @property string|null $publishedById
 * @property \Illuminate\Support\Carbon|null $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class AiAnalysis extends Model
{
    protected $table = 'AiAnalysis';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'options' => JsonValue::class,
        'result' => JsonValue::class,
        'inputTokens' => 'integer',
        'outputTokens' => 'integer',
        'cacheReadTokens' => 'integer',
        'cacheWriteTokens' => 'integer',
        'costUsd' => DecimalValue::class,
        'creditsCharged' => 'integer',
        'durationMs' => 'integer',
        'publishedAt' => 'datetime',
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }
}
