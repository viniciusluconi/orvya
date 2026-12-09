<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "CaptainDocument". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $assistantId
 * @property string $title
 * @property string $kind
 * @property string|null $sourceUrl
 * @property string|null $storageKey
 * @property string|null $mimeType
 * @property int|null $sizeBytes
 * @property string $content
 * @property string|null $contentHash
 * @property string $status
 * @property string|null $error
 * @property int $responseCount
 * @property bool $syncEnabled
 * @property \Illuminate\Support\Carbon|null $lastSyncedAt
 * @property \Illuminate\Support\Carbon|null $lastSyncAttemptedAt
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainDocument extends Model
{
    protected $table = 'CaptainDocument';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'sizeBytes' => 'integer',
        'responseCount' => 'integer',
        'syncEnabled' => 'boolean',
        'lastSyncedAt' => 'datetime',
        'lastSyncAttemptedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
