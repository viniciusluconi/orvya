<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;

/**
 * Tabela "PublicationSearch". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property \Illuminate\Support\Carbon|null $lastSyncAt
 * @property string|null $lastError
 * @property \Illuminate\Support\Carbon|null $lastErrorAt
 * @property array $unreadableKeys
 * @property int $unreadablePending
 * @property string $id
 * @property string $tenantId
 * @property string $kind
 * @property string $personKind
 * @property string $name
 * @property bool $homonymRisk
 * @property string|null $oabNumber
 * @property string|null $oabUf
 * @property string|null $cpf
 * @property string $scope
 * @property array $states
 * @property array $recipientIds
 * @property bool $isActive
 * @property \Illuminate\Support\Carbon $activeFrom
 * @property \Illuminate\Support\Carbon $createdAt
 */
class PublicationSearch extends Model
{
    protected $table = 'PublicationSearch';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'lastSyncAt' => 'datetime',
        'lastErrorAt' => 'datetime',
        'unreadableKeys' => PgArray::class,
        'unreadablePending' => 'integer',
        'homonymRisk' => 'boolean',
        'states' => PgArray::class,
        'recipientIds' => PgArray::class,
        'isActive' => 'boolean',
        'activeFrom' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
