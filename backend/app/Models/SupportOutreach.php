<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SupportOutreach". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $journey
 * @property string $category
 * @property string $dedupeKey
 * @property string $phone
 * @property string|null $userId
 * @property string|null $tenantId
 * @property string|null $invoiceId
 * @property string|null $conversationId
 * @property string|null $messageId
 * @property string|null $templateName
 * @property string $status
 * @property string|null $reason
 * @property string|null $reply
 * @property \Illuminate\Support\Carbon|null $repliedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SupportOutreach extends Model
{
    protected $table = 'SupportOutreach';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'repliedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function conversation(): BelongsTo
    {
        return $this->belongsTo(SupportConversation::class, 'conversationId', 'id');
    }
}
