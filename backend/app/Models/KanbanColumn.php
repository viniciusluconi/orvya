<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "KanbanColumn". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $boardId
 * @property string $name
 * @property int $position
 * @property string|null $mapsToStatus
 */
class KanbanColumn extends Model
{
    protected $table = 'KanbanColumn';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'position' => 'integer',
    ];

    public function board(): BelongsTo
    {
        return $this->belongsTo(KanbanBoard::class, 'boardId', 'id');
    }

    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class, 'kanbanColumnId', 'id');
    }
}
