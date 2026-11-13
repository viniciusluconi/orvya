<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SupportAiCall". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $conversationId
 * @property string|null $messageId
 * @property string $purpose
 * @property string $model
 * @property string|null $effort
 * @property int $inputTokens
 * @property int $cacheReadTokens
 * @property int $cacheWriteTokens
 * @property int $outputTokens
 * @property string $costUsd
 * @property int $durationMs
 * @property string|null $stopReason
 * @property string|null $error
 * @property bool $discarded
 * @property \Illuminate\Support\Carbon $createdAt
 */
class SupportAiCall extends Model
{
    protected $table = 'SupportAiCall';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'inputTokens' => 'integer',
        'cacheReadTokens' => 'integer',
        'cacheWriteTokens' => 'integer',
        'outputTokens' => 'integer',
        'costUsd' => DecimalValue::class,
        'durationMs' => 'integer',
        'discarded' => 'boolean',
        'createdAt' => 'datetime',
    ];

    public function conversation(): BelongsTo
    {
        return $this->belongsTo(SupportConversation::class, 'conversationId', 'id');
    }
}
