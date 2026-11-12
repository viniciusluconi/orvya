<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "OdsignConnection". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $apiTokenEnc
 * @property string $apiTokenLast4
 * @property string|null $webhookSecretEnc
 * @property string $webhookTokenEnc
 * @property string $webhookTokenHash
 * @property string $status
 * @property int|null $accountTotal
 * @property bool $autoArchive
 * @property \Illuminate\Support\Carbon|null $lastCheckedAt
 * @property string|null $lastError
 * @property \Illuminate\Support\Carbon|null $lastWebhookAt
 * @property string|null $lastWebhookEvent
 * @property \Illuminate\Support\Carbon|null $lastSyncAt
 * @property \Illuminate\Support\Carbon|null $syncedUntil
 * @property string|null $createdById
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
        'accountTotal' => 'integer',
        'autoArchive' => 'boolean',
        'lastCheckedAt' => 'datetime',
        'lastWebhookAt' => 'datetime',
        'lastSyncAt' => 'datetime',
        'syncedUntil' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
