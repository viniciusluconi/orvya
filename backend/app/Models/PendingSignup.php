<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "PendingSignup". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string|null $completedTenantId
 * @property string|null $completedUserId
 * @property string $id
 * @property string $tokenHash
 * @property string $email
 * @property string $payloadEnc
 * @property string $codeHash
 * @property int $attempts
 * @property string $channel
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property \Illuminate\Support\Carbon $sentAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class PendingSignup extends Model
{
    protected $table = 'PendingSignup';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'attempts' => 'integer',
        'expiresAt' => 'datetime',
        'sentAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
