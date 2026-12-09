<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainToolCall". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $runId
 * @property string $callId
 * @property string $name
 * @property string $kind
 * @property string $status
 * @property mixed $arguments
 * @property mixed|null $result
 * @property string|null $error
 * @property string|null $approvedById
 * @property \Illuminate\Support\Carbon|null $approvedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainToolCall extends Model
{
    protected $table = 'CaptainToolCall';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'arguments' => JsonValue::class,
        'result' => JsonValue::class,
        'approvedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
