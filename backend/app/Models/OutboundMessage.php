<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "OutboundMessage". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $tenantId
 * @property string $channel
 * @property string $to
 * @property string $template
 * @property string|null $subject
 * @property mixed $payload
 * @property string $status
 * @property string|null $error
 * @property \Illuminate\Support\Carbon|null $sentAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property int $attempts
 * @property \Illuminate\Support\Carbon|null $lastAttemptAt
 */
class OutboundMessage extends Model
{
    protected $table = 'OutboundMessage';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'payload' => JsonValue::class,
        'sentAt' => 'datetime',
        'createdAt' => 'datetime',
        'attempts' => 'integer',
        'lastAttemptAt' => 'datetime',
    ];
}
