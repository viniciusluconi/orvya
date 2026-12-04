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
 * @property string|null $inboxId
 * @property string|null $phoneNumberId
 * @property string $mode
 * @property string|null $assignedToId
 * @property string|null $handoffReason
 * @property \Illuminate\Support\Carbon|null $handoffAt
 * @property \Illuminate\Support\Carbon|null $lastInboundAt
 * @property \Illuminate\Support\Carbon|null $lastMessageAt
 * @property string|null $lastPreview
 * @property string|null $lastDirection
 * @property int $unread
 * @property string|null $answeredSeq
 * @property \Illuminate\Support\Carbon|null $teamNotifiedAt
 * @property \Illuminate\Support\Carbon|null $openedAt
 * @property \Illuminate\Support\Carbon|null $ratingRequestedAt
 * @property \Illuminate\Support\Carbon|null $closedAt
 * @property int|null $rating
 * @property string|null $ratingComment
 * @property \Illuminate\Support\Carbon|null $snoozedUntil
 * @property \Illuminate\Support\Carbon|null $typingUntil
 * @property \Illuminate\Support\Carbon|null $contactTypingUntil
 * @property \Illuminate\Support\Carbon|null $contactSeenAt
 * @property mixed|null $meta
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
        'lastInboundAt' => 'datetime',
        'lastMessageAt' => 'datetime',
        'unread' => 'integer',
        'answeredSeq' => BigIntString::class,
        'teamNotifiedAt' => 'datetime',
        'openedAt' => 'datetime',
        'ratingRequestedAt' => 'datetime',
        'closedAt' => 'datetime',
        'rating' => 'integer',
        'snoozedUntil' => 'datetime',
        'typingUntil' => 'datetime',
        'contactTypingUntil' => 'datetime',
        'contactSeenAt' => 'datetime',
        'meta' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function contact(): BelongsTo
    {
        return $this->belongsTo(SupportContact::class, 'contactId', 'id');
    }

    public function inbox(): BelongsTo
    {
        return $this->belongsTo(SupportInbox::class, 'inboxId', 'id');
    }

    public function messages(): HasMany
    {
        return $this->hasMany(SupportMessage::class, 'conversationId', 'id');
    }

    public function outreach(): HasMany
    {
        return $this->hasMany(SupportOutreach::class, 'conversationId', 'id');
    }

    public function labels(): HasMany
    {
        return $this->hasMany(SupportConversationLabel::class, 'conversationId', 'id');
    }

    public function notes(): HasMany
    {
        return $this->hasMany(SupportNote::class, 'conversationId', 'id');
    }
}
