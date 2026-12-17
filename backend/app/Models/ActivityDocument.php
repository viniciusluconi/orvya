<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Carbon;

/**
 * Tabela "ActivityDocument". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $activityId
 * @property string $documentId
 * @property string $createdById
 * @property Carbon $createdAt
 */
class ActivityDocument extends Model
{
    protected $table = 'ActivityDocument';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
    ];

    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class, 'activityId', 'id');
    }

    public function document(): BelongsTo
    {
        return $this->belongsTo(Document::class, 'documentId', 'id');
    }
}
