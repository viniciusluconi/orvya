<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "EmailInbound". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property int $uid
 * @property string $messageId
 * @property string|null $fromEmail
 * @property string|null $fromName
 * @property string|null $toEmails
 * @property string|null $subject
 * @property string $kind
 * @property string|null $bounceEmail
 * @property string|null $bounceStatus
 * @property string|null $bounceDetail
 * @property \Illuminate\Support\Carbon|null $receivedAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class EmailInbound extends Model
{
    protected $table = 'EmailInbound';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'uid' => 'integer',
        'receivedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
