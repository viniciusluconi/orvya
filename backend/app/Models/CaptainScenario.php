<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "CaptainScenario". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $assistantId
 * @property string $title
 * @property string $description
 * @property string $instruction
 * @property bool $enabled
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainScenario extends Model
{
    protected $table = 'CaptainScenario';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
