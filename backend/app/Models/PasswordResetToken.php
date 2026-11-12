<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "PasswordResetToken". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $userId
 * @property string $tokenHash
 * @property string|null $requestTokenHash
 * @property string|null $codeHash
 * @property string $channel
 * @property int $attempts
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property \Illuminate\Support\Carbon|null $usedAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class PasswordResetToken extends Model
{
    protected $table = 'PasswordResetToken';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'attempts' => 'integer',
        'expiresAt' => 'datetime',
        'usedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
