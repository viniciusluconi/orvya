<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Model;

/**
 * Tabela "TenantExport". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $requestedById
 * @property bool $includeFiles
 * @property string $status
 * @property int $progressPct
 * @property \Illuminate\Support\Carbon|null $heartbeatAt
 * @property string|null $fileKey
 * @property string|null $sizeBytes
 * @property string|null $error
 * @property \Illuminate\Support\Carbon|null $expiresAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 */
class TenantExport extends Model
{
    protected $table = 'TenantExport';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'includeFiles' => 'boolean',
        'progressPct' => 'integer',
        'heartbeatAt' => 'datetime',
        'sizeBytes' => BigIntString::class,
        'expiresAt' => 'datetime',
        'createdAt' => 'datetime',
        'finishedAt' => 'datetime',
    ];
}
