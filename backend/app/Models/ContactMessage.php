<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ContactMessage". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $contactId
 * @property string|null $matterId
 * @property string $channel
 * @property string $toAddress
 * @property string|null $subject
 * @property string $body
 * @property string|null $templateId
 * @property string $sentById
 * @property string|null $outboundMessageId
 * @property \Illuminate\Support\Carbon $createdAt
 */
class ContactMessage extends Model
{
    protected $table = 'ContactMessage';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
    ];

    public function contact(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'contactId', 'id');
    }

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }
}
