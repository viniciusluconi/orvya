<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "CaptainResponse". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $assistantId
 * @property string $question
 * @property string $answer
 * @property string $status
 * @property string|null $documentId
 * @property string|null $conversationId
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainResponse extends Model
{
    protected $table = 'CaptainResponse';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function assistant(): BelongsTo
    {
        return $this->belongsTo(CaptainAssistant::class, 'assistantId', 'id');
    }

    public function document(): BelongsTo
    {
        return $this->belongsTo(CaptainDocument::class, 'documentId', 'id');
    }
}
