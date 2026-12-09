<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainRun". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $userId
 * @property string|null $assistantId
 * @property string|null $chatId
 * @property string $kind
 * @property string $status
 * @property mixed $context
 * @property mixed $transcript
 * @property int $inputTokens
 * @property int $outputTokens
 * @property int $modelCalls
 * @property string|null $error
 * @property \Illuminate\Support\Carbon|null $finishedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainRun extends Model
{
    protected $table = 'CaptainRun';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'context' => JsonValue::class,
        'transcript' => JsonValue::class,
        'inputTokens' => 'integer',
        'outputTokens' => 'integer',
        'modelCalls' => 'integer',
        'finishedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
