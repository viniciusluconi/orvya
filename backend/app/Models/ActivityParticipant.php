<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ActivityParticipant". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $activityId
 * @property string $userId
 * @property string $tenantId
 */
class ActivityParticipant extends Model
{
    protected $table = 'ActivityParticipant';

    protected $primaryKey = 'activityId';

    protected array $compositeKey = ['activityId', 'userId'];

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class, 'activityId', 'id');
    }
}
