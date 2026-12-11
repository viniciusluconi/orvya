<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "LegalKnowledgeVersion". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property int $version
 * @property string|null $label
 * @property \Illuminate\Support\Carbon $baseDate
 * @property bool $isActive
 * @property string $fileName
 * @property string $sha256
 * @property string $source
 * @property int $sectionCount
 * @property int $verifyCount
 * @property int $verifySections
 * @property int $tokens
 * @property int $coreTokens
 * @property mixed $warnings
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon|null $activatedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class LegalKnowledgeVersion extends Model
{
    protected $table = 'LegalKnowledgeVersion';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'version' => 'integer',
        'baseDate' => 'date',
        'isActive' => 'boolean',
        'sectionCount' => 'integer',
        'verifyCount' => 'integer',
        'verifySections' => 'integer',
        'tokens' => 'integer',
        'coreTokens' => 'integer',
        'warnings' => JsonValue::class,
        'activatedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function sections(): HasMany
    {
        return $this->hasMany(LegalKnowledgeSection::class, 'versionId', 'id');
    }
}
