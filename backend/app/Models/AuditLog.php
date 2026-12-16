<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "AuditLog". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $tenantId
 * @property string|null $actorId
 * @property string|null $actorRole
 * @property string|null $impersonatorId
 * @property string $action
 * @property string|null $entity
 * @property string|null $entityId
 * @property mixed|null $before
 * @property mixed|null $after
 * @property string|null $reason
 * @property string|null $requestId
 * @property string|null $ip
 * @property string|null $userAgent
 * @property string|null $source
 * @property \Illuminate\Support\Carbon $createdAt
 */
class AuditLog extends Model
{
    protected $table = 'AuditLog';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'before' => JsonValue::class,
        'after' => JsonValue::class,
        'createdAt' => 'datetime',
    ];
}
