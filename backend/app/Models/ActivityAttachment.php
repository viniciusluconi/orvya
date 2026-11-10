<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ActivityAttachment". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $activityId
 * @property string $fileName
 * @property string $storageKey
 * @property string $mimeType
 * @property int $sizeBytes
 * @property string $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 */
class ActivityAttachment extends Model
{
    protected $table = 'ActivityAttachment';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'sizeBytes' => 'integer',
        'createdAt' => 'datetime',
    ];

    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class, 'activityId', 'id');
    }
}
