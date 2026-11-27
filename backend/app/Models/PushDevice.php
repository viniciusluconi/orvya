<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "PushDevice". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $userId
 * @property string|null $sessionId
 * @property string $token
 * @property string $environment
 * @property string $platform
 * @property string|null $appVersion
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $lastSeenAt
 */
class PushDevice extends Model
{
    protected $table = 'PushDevice';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
        'lastSeenAt' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'userId', 'id');
    }

    public function session(): BelongsTo
    {
        return $this->belongsTo(Session::class, 'sessionId', 'id');
    }
}
