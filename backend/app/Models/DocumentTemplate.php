<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "DocumentTemplate". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $title
 * @property string $contentHtml
 * @property string $fileName
 * @property string|null $storageKey
 * @property string|null $sourceName
 * @property int $sizeBytes
 * @property mixed $customVariables
 * @property int $position
 * @property string|null $authorId
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class DocumentTemplate extends Model
{
    protected $table = 'DocumentTemplate';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'sizeBytes' => 'integer',
        'customVariables' => JsonValue::class,
        'position' => 'integer',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
