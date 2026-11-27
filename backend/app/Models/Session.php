<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Session". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $kind
 * @property string $userId
 * @property string|null $tenantId
 * @property bool $remember
 * @property string|null $ip
 * @property string|null $userAgent
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $lastSeenAt
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property \Illuminate\Support\Carbon $absoluteExpiresAt
 * @property \Illuminate\Support\Carbon|null $revokedAt
 * @property string|null $impersonatedBy
 * @property string|null $impersonationMode
 * @property string|null $impersonationReason
 * @property \Illuminate\Support\Carbon|null $impersonationEndsAt
 * @property string|null $parentSessionId
 */
class Session extends Model
{
    protected $table = 'Session';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'remember' => 'boolean',
        'createdAt' => 'datetime',
        'lastSeenAt' => 'datetime',
        'expiresAt' => 'datetime',
        'absoluteExpiresAt' => 'datetime',
        'revokedAt' => 'datetime',
        'impersonationEndsAt' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'userId', 'id');
    }

    public function pushDevices(): HasMany
    {
        return $this->hasMany(PushDevice::class, 'sessionId', 'id');
    }
}
