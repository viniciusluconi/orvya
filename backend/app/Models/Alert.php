<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;

/**
 * Tabela "Alert". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $userId
 * @property string $category
 * @property bool $important
 * @property string $title
 * @property string|null $body
 * @property string|null $link
 * @property \Illuminate\Support\Carbon|null $readAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property string|null $movementMatterId
 * @property string|null $movementGroupKey
 * @property array $movementIds
 * @property array $handledMovementIds
 * @property string|null $dedupeKey
 * @property string|null $activityId
 * @property string|null $documentId
 * @property string|null $consultationId
 * @property string|null $matterId
 */
class Alert extends Model
{
    protected $table = 'Alert';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'important' => 'boolean',
        'readAt' => 'datetime',
        'createdAt' => 'datetime',
        'movementIds' => PgArray::class,
        'handledMovementIds' => PgArray::class,
    ];
}
