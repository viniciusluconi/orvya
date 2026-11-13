<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "SupportConversation". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $channel
 * @property string $channelKey
 * @property string $contactId
 * @property string|null $phoneNumberId
 * @property string $mode
 * @property string|null $assignedToId
 * @property string|null $handoffReason
 * @property \Illuminate\Support\Carbon|null $handoffAt
 * @property string|null $verifiedUserId
 * @property \Illuminate\Support\Carbon|null $verifiedAt
 * @property \Illuminate\Support\Carbon|null $lastInboundAt
 * @property \Illuminate\Support\Carbon|null $lastMessageAt
 * @property string|null $lastPreview
 * @property string|null $lastDirection
 * @property int $unread
 * @property string|null $answeredSeq
 * @property \Illuminate\Support\Carbon|null $teamNotifiedAt
 * @property \Illuminate\Support\Carbon|null $openedAt
 * @property \Illuminate\Support\Carbon|null $nudgedAt
 * @property \Illuminate\Support\Carbon|null $ratingRequestedAt
 * @property \Illuminate\Support\Carbon|null $closedAt
 * @property int|null $rating
 * @property string|null $ratingComment
 * @property \Illuminate\Support\Carbon|null $typingUntil
 * @property string|null $visitorTokenHash
 * @property mixed|null $origin
 * @property mixed|null $assistantState
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SupportConversation extends Model
{
    protected $table = 'SupportConversation';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'handoffAt' => 'datetime',
        'verifiedAt' => 'datetime',
        'lastInboundAt' => 'datetime',
        'lastMessageAt' => 'datetime',
        'unread' => 'integer',
        'answeredSeq' => BigIntString::class,
        'teamNotifiedAt' => 'datetime',
        'openedAt' => 'datetime',
        'nudgedAt' => 'datetime',
        'ratingRequestedAt' => 'datetime',
        'closedAt' => 'datetime',
        'rating' => 'integer',
        'typingUntil' => 'datetime',
        'origin' => JsonValue::class,
        'assistantState' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function contact(): BelongsTo
    {
        return $this->belongsTo(SupportContact::class, 'contactId', 'id');
    }

    public function messages(): HasMany
    {
        return $this->hasMany(SupportMessage::class, 'conversationId', 'id');
    }

    public function verifications(): HasMany
    {
        return $this->hasMany(SupportVerification::class, 'conversationId', 'id');
    }

    public function actions(): HasMany
    {
        return $this->hasMany(SupportAction::class, 'conversationId', 'id');
    }

    public function aiCalls(): HasMany
    {
        return $this->hasMany(SupportAiCall::class, 'conversationId', 'id');
    }

    public function outreach(): HasMany
    {
        return $this->hasMany(SupportOutreach::class, 'conversationId', 'id');
    }
}
