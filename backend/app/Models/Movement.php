<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "Movement". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string|null $sourceKey
 * @property mixed|null $provenance
 * @property string $id
 * @property string $tenantId
 * @property string $matterId
 * @property string|null $instanceId
 * @property string $source
 * @property \Illuminate\Support\Carbon $occurredAt
 * @property string $contentHtml
 * @property bool $shareWithClient
 * @property \Illuminate\Support\Carbon|null $sharedAt
 * @property string|null $responsibleId
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 */
class Movement extends Model
{
    protected $table = 'Movement';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'provenance' => JsonValue::class,
        'occurredAt' => 'datetime',
        'shareWithClient' => 'boolean',
        'sharedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }
}
