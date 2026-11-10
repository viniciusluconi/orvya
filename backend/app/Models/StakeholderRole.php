<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "StakeholderRole". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $tenantId
 * @property string $name
 * @property string|null $oppositeId
 */
class StakeholderRole extends Model
{
    protected $table = 'StakeholderRole';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;
}
