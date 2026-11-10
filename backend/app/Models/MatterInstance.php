<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "MatterInstance". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $matterId
 * @property string $kind
 * @property string|null $parentId
 * @property string $instance
 * @property string|null $courtId
 * @property string|null $cnjNumber
 * @property string|null $searchType
 * @property string $status
 * @property bool $isMonitored
 * @property \Illuminate\Support\Carbon $createdAt
 */
class MatterInstance extends Model
{
    protected $table = 'MatterInstance';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'isMonitored' => 'boolean',
        'createdAt' => 'datetime',
    ];

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }
}
