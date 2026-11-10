<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "CostCenter". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $name
 * @property string $status
 */
class CostCenter extends Model
{
    protected $table = 'CostCenter';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    public function entries(): HasMany
    {
        return $this->hasMany(FinancialEntry::class, 'costCenterId', 'id');
    }
}
