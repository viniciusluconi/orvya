<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SupportVerification". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $conversationId
 * @property string $userId
 * @property string $codeHash
 * @property int $attempts
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property \Illuminate\Support\Carbon|null $sentAt
 * @property \Illuminate\Support\Carbon|null $consumedAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class SupportVerification extends Model
{
    protected $table = 'SupportVerification';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'attempts' => 'integer',
        'expiresAt' => 'datetime',
        'sentAt' => 'datetime',
        'consumedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];

    public function conversation(): BelongsTo
    {
        return $this->belongsTo(SupportConversation::class, 'conversationId', 'id');
    }
}
