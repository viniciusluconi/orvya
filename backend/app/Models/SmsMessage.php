<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "SmsMessage". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $purpose
 * @property string|null $userId
 * @property string|null $phoneLast4
 * @property string|null $providerId
 * @property string $status
 * @property string|null $error
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SmsMessage extends Model
{
    protected $table = 'SmsMessage';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
