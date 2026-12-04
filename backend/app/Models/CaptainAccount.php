<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainAccount". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $provider
 * @property string|null $model
 * @property string|null $effort
 * @property mixed $features
 * @property string $members
 * @property int|null $monthlyActionLimit
 * @property string|null $claudeKeyEnc
 * @property string|null $claudeKeyLast4
 * @property \Illuminate\Support\Carbon|null $claudeKeyCheckedAt
 * @property string|null $chatgptAccessEnc
 * @property string|null $chatgptRefreshEnc
 * @property \Illuminate\Support\Carbon|null $chatgptExpiresAt
 * @property string|null $chatgptAccountId
 * @property string|null $chatgptEmail
 * @property string|null $chatgptPlan
 * @property string|null $chatgptUserId
 * @property \Illuminate\Support\Carbon|null $chatgptConnectedAt
 * @property string|null $lastError
 * @property \Illuminate\Support\Carbon|null $lastErrorAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainAccount extends Model
{
    protected $table = 'CaptainAccount';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'features' => JsonValue::class,
        'monthlyActionLimit' => 'integer',
        'claudeKeyCheckedAt' => 'datetime',
        'chatgptExpiresAt' => 'datetime',
        'chatgptConnectedAt' => 'datetime',
        'lastErrorAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
