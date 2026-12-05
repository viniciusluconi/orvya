<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SupportMessage". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $seq
 * @property string $conversationId
 * @property string $direction
 * @property string $author
 * @property string|null $senderId
 * @property string|null $action
 * @property string $type
 * @property string|null $body
 * @property mixed|null $media
 * @property mixed|null $interactive
 * @property mixed|null $reactions
 * @property string|null $templateName
 * @property string|null $templateLanguage
 * @property string|null $intent
 * @property string|null $contextWamid
 * @property string|null $wamid
 * @property string|null $waId
 * @property string|null $bsuid
 * @property string|null $phoneNumberId
 * @property string|null $status
 * @property string|null $errorCode
 * @property string|null $error
 * @property string|null $pricingCategory
 * @property string|null $pricingType
 * @property bool|null $billable
 * @property \Illuminate\Support\Carbon|null $sentAt
 * @property \Illuminate\Support\Carbon|null $deliveredAt
 * @property \Illuminate\Support\Carbon|null $readAt
 * @property \Illuminate\Support\Carbon|null $failedAt
 * @property bool $answered
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SupportMessage extends Model
{
    protected $table = 'SupportMessage';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'seq' => BigIntString::class,
        'media' => JsonValue::class,
        'interactive' => JsonValue::class,
        'reactions' => JsonValue::class,
        'billable' => 'boolean',
        'sentAt' => 'datetime',
        'deliveredAt' => 'datetime',
        'readAt' => 'datetime',
        'failedAt' => 'datetime',
        'answered' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function conversation(): BelongsTo
    {
        return $this->belongsTo(SupportConversation::class, 'conversationId', 'id');
    }
}
