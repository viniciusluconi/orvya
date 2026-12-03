<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SupportContactInbox". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $contactId
 * @property string $inboxId
 * @property string $sourceId
 * @property bool $hmacVerified
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SupportContactInbox extends Model
{
    protected $table = 'SupportContactInbox';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'hmacVerified' => 'boolean',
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
}
