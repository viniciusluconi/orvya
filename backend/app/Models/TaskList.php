<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "TaskList". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $ownerId
 * @property string $name
 * @property bool $isDefault
 * @property int $sortOrder
 * @property string|null $teamId
 * @property string|null $lastAssignedUserId
 */
class TaskList extends Model
{
    protected $table = 'TaskList';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'isDefault' => 'boolean',
        'sortOrder' => 'integer',
    ];

    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class, 'taskListId', 'id');
    }
}
