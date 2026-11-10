<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SignatureArtifact". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $envelopeId
 * @property string $kind
 * @property int $position
 * @property string $storageKey
 * @property int $sizeBytes
 * @property string $mimeType
 * @property string $sha256
 * @property \Illuminate\Support\Carbon $createdAt
 */
class SignatureArtifact extends Model
{
    protected $table = 'SignatureArtifact';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'position' => 'integer',
        'sizeBytes' => 'integer',
        'createdAt' => 'datetime',
    ];

    public function envelope(): BelongsTo
    {
        return $this->belongsTo(SignatureEnvelope::class, 'envelopeId', 'id');
    }
}
