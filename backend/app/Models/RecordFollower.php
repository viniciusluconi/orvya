<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "RecordFollower". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $userId
 * @property string|null $matterId
 * @property string|null $consultationId
 * @property \Illuminate\Support\Carbon $createdAt
 */
class RecordFollower extends Model
{
    protected $table = 'RecordFollower';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
    ];
}
