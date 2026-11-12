<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "PhoneVerification". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $userId
 * @property string $phone
 * @property string $codeHash
 * @property int $attempts
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property \Illuminate\Support\Carbon $sentAt
 * @property \Illuminate\Support\Carbon|null $consumedAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class PhoneVerification extends Model
{
    protected $table = 'PhoneVerification';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'attempts' => 'integer',
        'expiresAt' => 'datetime',
        'sentAt' => 'datetime',
        'consumedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
