<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "MatterRecordCounter". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property int $value
 */
class MatterRecordCounter extends Model
{
    protected $table = 'MatterRecordCounter';

    protected $primaryKey = 'tenantId';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'value' => 'integer',
    ];
}
