<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainMcpTool". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $mcpServerId
 * @property string $name
 * @property string $description
 * @property mixed $inputSchema
 * @property bool $readOnly
 * @property bool $approved
 * @property bool $enabled
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainMcpTool extends Model
{
    protected $table = 'CaptainMcpTool';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'inputSchema' => JsonValue::class,
        'readOnly' => 'boolean',
        'approved' => 'boolean',
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
