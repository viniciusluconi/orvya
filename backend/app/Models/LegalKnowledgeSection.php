<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "LegalKnowledgeSection". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $versionId
 * @property int $position
 * @property string $partNumber
 * @property string $partTitle
 * @property string $number
 * @property string $title
 * @property string $content
 * @property int $verifyCount
 * @property bool $isCore
 * @property int $tokens
 * @property mixed $search
 */
class LegalKnowledgeSection extends Model
{
    protected $table = 'LegalKnowledgeSection';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'position' => 'integer',
        'verifyCount' => 'integer',
        'isCore' => 'boolean',
        'tokens' => 'integer',
    ];

    public function version(): BelongsTo
    {
        return $this->belongsTo(LegalKnowledgeVersion::class, 'versionId', 'id');
    }
}
