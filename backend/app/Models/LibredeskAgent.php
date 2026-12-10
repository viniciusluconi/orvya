<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "LibredeskAgent". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $userId
 * @property int|null $agentId
 * @property string $email
 * @property string|null $role
 * @property bool $enabled
 * @property \Illuminate\Support\Carbon|null $syncedAt
 * @property string|null $lastError
 * @property string|null $passwordFingerprint
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class LibredeskAgent extends Model
{
    protected $table = 'LibredeskAgent';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'agentId' => 'integer',
        'enabled' => 'boolean',
        'syncedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
