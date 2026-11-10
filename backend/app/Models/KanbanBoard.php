<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "KanbanBoard". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $name
 * @property bool $isDefault
 * @property \Illuminate\Support\Carbon $createdAt
 */
class KanbanBoard extends Model
{
    protected $table = 'KanbanBoard';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'isDefault' => 'boolean',
        'createdAt' => 'datetime',
    ];

    public function columns(): HasMany
    {
        return $this->hasMany(KanbanColumn::class, 'boardId', 'id');
    }
}
