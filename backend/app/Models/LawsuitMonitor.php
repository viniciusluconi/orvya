<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;

/**
 * Tabela "LawsuitMonitor". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property \Illuminate\Support\Carbon|null $pausedAt
 * @property bool $autoImport
 * @property bool $autoImportPending
 * @property string|null $modalityId
 * @property mixed|null $parameters
 * @property string|null $searchGroupId
 * @property string|null $providerSearchId
 * @property int $searchAttempt
 * @property \Illuminate\Support\Carbon|null $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 * @property string|null $errorCode
 * @property string|null $errorMessage
 * @property array $withoutParties
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property string $id
 * @property string $tenantId
 * @property string|null $matterId
 * @property string $mode
 * @property string|null $courtId
 * @property string|null $cnjNumber
 * @property string|null $oabNumber
 * @property string|null $oabUf
 * @property string $status
 * @property mixed|null $result
 * @property \Illuminate\Support\Carbon|null $lastSyncAt
 * @property int $creditsUsed
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 */
class LawsuitMonitor extends Model
{
    protected $table = 'LawsuitMonitor';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'pausedAt' => 'datetime',
        'autoImport' => 'boolean',
        'autoImportPending' => 'boolean',
        'parameters' => JsonValue::class,
        'searchAttempt' => 'integer',
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
        'withoutParties' => PgArray::class,
        'updatedAt' => 'datetime',
        'result' => JsonValue::class,
        'lastSyncAt' => 'datetime',
        'creditsUsed' => 'integer',
        'createdAt' => 'datetime',
    ];
}
