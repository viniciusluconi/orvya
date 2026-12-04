<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SupportConversationLabel". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $conversationId
 * @property string $labelId
 * @property \Illuminate\Support\Carbon $createdAt
 */
class SupportConversationLabel extends Model
{
    protected $table = 'SupportConversationLabel';

    protected $primaryKey = 'conversationId';

    protected array $compositeKey = ['conversationId', 'labelId'];

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
    ];

    public function conversation(): BelongsTo
    {
        return $this->belongsTo(SupportConversation::class, 'conversationId', 'id');
    }

    public function label(): BelongsTo
    {
        return $this->belongsTo(SupportLabel::class, 'labelId', 'id');
    }
}
