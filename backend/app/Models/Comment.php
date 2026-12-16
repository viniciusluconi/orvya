<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "Comment". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $activityId
 * @property string|null $matterId
 * @property string|null $authorId
 * @property string $kind
 * @property string $text
 * @property array $mentions
 * @property \Illuminate\Support\Carbon $createdAt
 * @property string|null $consultationId
 * @property string|null $contactId
 */
class Comment extends Model
{
    protected $table = 'Comment';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'mentions' => PgArray::class,
        'createdAt' => 'datetime',
    ];

    public function activity(): BelongsTo
    {
        return $this->belongsTo(Activity::class, 'activityId', 'id');
    }
}
