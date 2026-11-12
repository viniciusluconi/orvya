<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Team". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $name
 * @property \Illuminate\Support\Carbon $createdAt
 */
class Team extends Model
{
    protected $table = 'Team';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
    ];

    public function members(): HasMany
    {
        return $this->hasMany(TeamMember::class, 'teamId', 'id');
    }

    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class, 'responsibleTeamId', 'id');
    }

    public function matters(): HasMany
    {
        return $this->hasMany(Matter::class, 'responsibleTeamId', 'id');
    }
}
