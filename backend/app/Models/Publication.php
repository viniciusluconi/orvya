<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;

/**
 * Tabela "Publication". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $searchId
 * @property string $source
 * @property \Illuminate\Support\Carbon $publishedAt
 * @property string|null $journal
 * @property string $content
 * @property string|null $cnjNumber
 * @property string|null $communicationType
 * @property string|null $courtUnit
 * @property string|null $sourceUrl
 * @property \Illuminate\Support\Carbon|null $canceledAt
 * @property string|null $cancelReason
 * @property string $status
 * @property string|null $matterId
 * @property string|null $treatedById
 * @property \Illuminate\Support\Carbon|null $treatedAt
 * @property bool $alertPending
 * @property array $alertUserIds
 * @property array $alertedUserIds
 * @property \Illuminate\Support\Carbon $createdAt
 */
class Publication extends Model
{
    protected $table = 'Publication';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'publishedAt' => 'datetime',
        'canceledAt' => 'datetime',
        'treatedAt' => 'datetime',
        'alertPending' => 'boolean',
        'alertUserIds' => PgArray::class,
        'alertedUserIds' => PgArray::class,
        'createdAt' => 'datetime',
    ];
}
