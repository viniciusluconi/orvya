<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "CaptainScenario". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $assistantId
 * @property string $title
 * @property string $description
 * @property string $instruction
 * @property mixed $tools
 * @property bool $enabled
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainScenario extends Model
{
    protected $table = 'CaptainScenario';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'tools' => JsonValue::class,
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function assistant(): BelongsTo
    {
        return $this->belongsTo(CaptainAssistant::class, 'assistantId', 'id');
    }
}
