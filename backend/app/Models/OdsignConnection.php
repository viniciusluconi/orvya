<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "OdsignConnection". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $accessTokenEnc
 * @property \Illuminate\Support\Carbon|null $accessTokenExpiresAt
 * @property string|null $refreshTokenEnc
 * @property mixed $scopes
 * @property string|null $odsignConnectionId
 * @property string|null $odsignAccountId
 * @property string|null $odsignAccountName
 * @property string|null $odsignUserName
 * @property string|null $odsignUserEmail
 * @property string|null $odsignUserRole
 * @property mixed|null $plan
 * @property string $status
 * @property string|null $provisionStatus
 * @property string|null $provisionReason
 * @property \Illuminate\Support\Carbon|null $provisionedAt
 * @property int|null $accountTotal
 * @property bool $autoArchive
 * @property \Illuminate\Support\Carbon|null $lastCheckedAt
 * @property string|null $lastError
 * @property \Illuminate\Support\Carbon|null $lastWebhookAt
 * @property string|null $lastWebhookEvent
 * @property \Illuminate\Support\Carbon|null $lastSyncAt
 * @property \Illuminate\Support\Carbon|null $syncedUntil
 * @property \Illuminate\Support\Carbon|null $lastRefreshAt
 * @property string|null $createdById
 * @property string|null $connectedById
 * @property \Illuminate\Support\Carbon|null $connectedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class OdsignConnection extends Model
{
    protected $table = 'OdsignConnection';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'accessTokenExpiresAt' => 'datetime',
        'scopes' => JsonValue::class,
        'plan' => JsonValue::class,
        'provisionedAt' => 'datetime',
        'accountTotal' => 'integer',
        'autoArchive' => 'boolean',
        'lastCheckedAt' => 'datetime',
        'lastWebhookAt' => 'datetime',
        'lastSyncAt' => 'datetime',
        'syncedUntil' => 'datetime',
        'lastRefreshAt' => 'datetime',
        'connectedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
