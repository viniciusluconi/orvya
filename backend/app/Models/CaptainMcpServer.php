<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "CaptainMcpServer". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $assistantId
 * @property string $name
 * @property string $url
 * @property string $authType
 * @property string|null $authHeader
 * @property string|null $tokenEnc
 * @property string $status
 * @property string|null $lastError
 * @property \Illuminate\Support\Carbon|null $lastCheckedAt
 * @property bool $enabled
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainMcpServer extends Model
{
    protected $table = 'CaptainMcpServer';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'lastCheckedAt' => 'datetime',
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
