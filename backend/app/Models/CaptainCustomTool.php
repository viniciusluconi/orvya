<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "CaptainCustomTool". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $assistantId
 * @property string $slug
 * @property string $title
 * @property string $description
 * @property string $endpointUrl
 * @property string $httpMethod
 * @property string $authType
 * @property string|null $authHeader
 * @property string|null $authSecretEnc
 * @property mixed $params
 * @property string|null $requestTemplate
 * @property bool $enabled
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainCustomTool extends Model
{
    protected $table = 'CaptainCustomTool';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'params' => JsonValue::class,
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function assistant(): BelongsTo
    {
        return $this->belongsTo(CaptainAssistant::class, 'assistantId', 'id');
    }
}
