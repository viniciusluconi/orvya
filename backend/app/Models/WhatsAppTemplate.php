<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "WhatsAppTemplate". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $metaId
 * @property string $name
 * @property string $language
 * @property string $category
 * @property string $status
 * @property string|null $parameterFormat
 * @property mixed $components
 * @property mixed|null $variables
 * @property string|null $quality
 * @property string|null $rejectedReason
 * @property string|null $statusDetail
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon|null $syncedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class WhatsAppTemplate extends Model
{
    protected $table = 'WhatsAppTemplate';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'components' => JsonValue::class,
        'variables' => JsonValue::class,
        'syncedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
