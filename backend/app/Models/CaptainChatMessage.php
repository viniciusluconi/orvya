<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainChatMessage". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $chatId
 * @property string $role
 * @property string $content
 * @property mixed $parts
 * @property mixed $mentions
 * @property string|null $skill
 * @property mixed $proposals
 * @property string $status
 * @property string|null $error
 * @property string|null $provider
 * @property string|null $model
 * @property \Illuminate\Support\Carbon $createdAt
 */
class CaptainChatMessage extends Model
{
    protected $table = 'CaptainChatMessage';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'parts' => JsonValue::class,
        'mentions' => JsonValue::class,
        'proposals' => JsonValue::class,
        'createdAt' => 'datetime',
    ];
}
