<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "AppRelease". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $version
 * @property string|null $previousVersion
 * @property string $notes
 * @property mixed $changes
 * @property string $status
 * @property string|null $log
 * @property string|null $requestedById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon|null $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 */
class AppRelease extends Model
{
    protected $table = 'AppRelease';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'changes' => JsonValue::class,
        'createdAt' => 'datetime',
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
    ];

    public function requestedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'requestedById', 'id');
    }
}
