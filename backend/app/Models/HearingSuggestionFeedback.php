<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "HearingSuggestionFeedback". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $userId
 * @property string|null $movementId
 * @property string|null $alertId
 * @property string $vote
 * @property string $source
 * @property string $rule
 * @property string $action
 * @property string $signature
 * @property string $movementText
 * @property mixed $suggestion
 * @property string|null $appliedDate
 * @property string|null $appliedTime
 * @property string|null $activityId
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class HearingSuggestionFeedback extends Model
{
    protected $table = 'HearingSuggestionFeedback';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'suggestion' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
