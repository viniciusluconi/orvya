<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "OdsignOauthAttempt". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $userId
 * @property string $sessionId
 * @property string $stateHash
 * @property string $verifierEnc
 * @property string $mode
 * @property string $status
 * @property string|null $errorCode
 * @property mixed|null $result
 * @property string|null $pendingEnc
 * @property \Illuminate\Support\Carbon|null $usedAt
 * @property \Illuminate\Support\Carbon|null $completedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class OdsignOauthAttempt extends Model
{
    protected $table = 'OdsignOauthAttempt';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'result' => JsonValue::class,
        'usedAt' => 'datetime',
        'completedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
