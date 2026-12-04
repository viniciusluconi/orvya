<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "CaptainChat". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $userId
 * @property string $title
 * @property bool $pinned
 * @property \Illuminate\Support\Carbon $lastMessageAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainChat extends Model
{
    protected $table = 'CaptainChat';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'pinned' => 'boolean',
        'lastMessageAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
