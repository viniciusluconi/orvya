<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "AdminTask". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $kind
 * @property string $status
 * @property mixed|null $input
 * @property mixed|null $result
 * @property string|null $error
 * @property string|null $requestedById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon|null $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 */
class AdminTask extends Model
{
    protected $table = 'AdminTask';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'input' => JsonValue::class,
        'result' => JsonValue::class,
        'createdAt' => 'datetime',
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
    ];

    public function requestedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'requestedById', 'id');
    }
}
