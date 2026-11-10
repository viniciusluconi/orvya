<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SignatureEnvelopeDocument". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $envelopeId
 * @property int $position
 * @property string $documentId
 * @property string|null $signedDocumentId
 * @property string $title
 * @property string $publicCode
 * @property int $pages
 * @property \Illuminate\Support\Carbon $createdAt
 */
class SignatureEnvelopeDocument extends Model
{
    protected $table = 'SignatureEnvelopeDocument';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'position' => 'integer',
        'pages' => 'integer',
        'createdAt' => 'datetime',
    ];

    public function envelope(): BelongsTo
    {
        return $this->belongsTo(SignatureEnvelope::class, 'envelopeId', 'id');
    }

    public function document(): BelongsTo
    {
        return $this->belongsTo(Document::class, 'documentId', 'id');
    }

    public function signedDocument(): BelongsTo
    {
        return $this->belongsTo(Document::class, 'signedDocumentId', 'id');
    }
}
