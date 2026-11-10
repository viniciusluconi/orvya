<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

/**
 * Tabela "Document". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $kind
 * @property string $description
 * @property string|null $url
 * @property string|null $storageKey
 * @property string|null $fileName
 * @property string|null $mimeType
 * @property string|null $sizeBytes
 * @property string|null $templateId
 * @property string|null $contentHtml
 * @property string|null $matterId
 * @property string|null $restrictedMatterId
 * @property string|null $consultationId
 * @property string|null $contactId
 * @property bool $shareWithClient
 * @property string $responsibleId
 * @property string $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 */
class Document extends Model
{
    protected $table = 'Document';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'sizeBytes' => BigIntString::class,
        'shareWithClient' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'deletedAt' => 'datetime',
    ];

    public function signatureEnvelopes(): HasMany
    {
        return $this->hasMany(SignatureEnvelope::class, 'documentId', 'id');
    }

    public function signedEnvelope(): HasOne
    {
        return $this->hasOne(SignatureEnvelope::class, 'signedDocumentId', 'id');
    }

    public function signatureSources(): HasMany
    {
        return $this->hasMany(SignatureEnvelopeDocument::class, 'documentId', 'id');
    }

    public function signatureResult(): HasOne
    {
        return $this->hasOne(SignatureEnvelopeDocument::class, 'signedDocumentId', 'id');
    }

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }

    public function restrictedMatter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'restrictedMatterId', 'id');
    }

    public function consultation(): BelongsTo
    {
        return $this->belongsTo(Consultation::class, 'consultationId', 'id');
    }
}
