<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "CaptainSession". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $assistantId
 * @property string|null $conversationId
 * @property string $anthropicSessionId
 * @property int|null $agentVersion
 * @property bool $playground
 * @property int $costCents
 * @property int $inputTokens
 * @property int $outputTokens
 * @property int $replies
 * @property int $handoffs
 * @property string|null $lastError
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainSession extends Model
{
    protected $table = 'CaptainSession';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'agentVersion' => 'integer',
        'playground' => 'boolean',
        'costCents' => 'integer',
        'inputTokens' => 'integer',
        'outputTokens' => 'integer',
        'replies' => 'integer',
        'handoffs' => 'integer',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function assistant(): BelongsTo
    {
        return $this->belongsTo(CaptainAssistant::class, 'assistantId', 'id');
    }
}
