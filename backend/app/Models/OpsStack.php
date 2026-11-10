<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "OpsStack". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $serverId
 * @property string $project
 * @property int $version
 * @property string $yaml
 * @property string $deployedById
 * @property \Illuminate\Support\Carbon $deployedAt
 * @property string|null $operationId
 */
class OpsStack extends Model
{
    protected $table = 'OpsStack';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'version' => 'integer',
        'deployedAt' => 'datetime',
    ];
}
