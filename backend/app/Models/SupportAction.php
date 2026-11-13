<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SupportAction". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $conversationId
 * @property string $type
 * @property string|null $target
 * @property string $summary
 * @property string $userId
 * @property string|null $tenantId
 * @property string $channel
 * @property string $status
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property string $idempotencyKey
 * @property mixed|null $result
 * @property \Illuminate\Support\Carbon|null $confirmedAt
 * @property \Illuminate\Support\Carbon|null $executedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SupportAction extends Model
{
    protected $table = 'SupportAction';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'expiresAt' => 'datetime',
        'result' => JsonValue::class,
        'confirmedAt' => 'datetime',
        'executedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function conversation(): BelongsTo
    {
        return $this->belongsTo(SupportConversation::class, 'conversationId', 'id');
    }
}
