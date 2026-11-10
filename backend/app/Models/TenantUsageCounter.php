<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "TenantUsageCounter". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $metric
 * @property string $period
 * @property int $value
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class TenantUsageCounter extends Model
{
    protected $table = 'TenantUsageCounter';

    protected $primaryKey = 'tenantId';

    protected array $compositeKey = ['tenantId', 'metric', 'period'];

    protected static bool $tenantScoped = true;

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'value' => 'integer',
        'updatedAt' => 'datetime',
    ];
}
