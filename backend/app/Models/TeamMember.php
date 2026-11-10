<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "TeamMember". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $teamId
 * @property string $userId
 * @property string $tenantId
 */
class TeamMember extends Model
{
    protected $table = 'TeamMember';

    protected $primaryKey = 'teamId';

    protected array $compositeKey = ['teamId', 'userId'];

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    public function team(): BelongsTo
    {
        return $this->belongsTo(Team::class, 'teamId', 'id');
    }
}
