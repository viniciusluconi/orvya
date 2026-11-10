<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "SignatureEnvelope". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $documentId
 * @property string|null $signedDocumentId
 * @property string|null $createdById
 * @property string $title
 * @property string|null $message
 * @property string $status
 * @property bool $sequential
 * @property int|null $activeGroup
 * @property int $expiresInDays
 * @property \Illuminate\Support\Carbon|null $expiresAt
 * @property string $publicCode
 * @property mixed $pages
 * @property int $fieldsVersion
 * @property \Illuminate\Support\Carbon|null $sentAt
 * @property \Illuminate\Support\Carbon|null $quotaConsumedAt
 * @property \Illuminate\Support\Carbon|null $completedAt
 * @property \Illuminate\Support\Carbon|null $canceledAt
 * @property string|null $cancelReason
 * @property string|null $refusedReason
 * @property string|null $sealStatus
 * @property mixed|null $sealInfo
 * @property int $attempts
 * @property \Illuminate\Support\Carbon|null $nextAttemptAt
 * @property string|null $lastError
 * @property \Illuminate\Support\Carbon|null $finalNoticeDueAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SignatureEnvelope extends Model
{
    protected $table = 'SignatureEnvelope';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'sequential' => 'boolean',
        'activeGroup' => 'integer',
        'expiresInDays' => 'integer',
        'expiresAt' => 'datetime',
        'pages' => JsonValue::class,
        'fieldsVersion' => 'integer',
        'sentAt' => 'datetime',
        'quotaConsumedAt' => 'datetime',
        'completedAt' => 'datetime',
        'canceledAt' => 'datetime',
        'sealInfo' => JsonValue::class,
        'attempts' => 'integer',
        'nextAttemptAt' => 'datetime',
        'finalNoticeDueAt' => 'datetime',
        'deletedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }

    public function document(): BelongsTo
    {
        return $this->belongsTo(Document::class, 'documentId', 'id');
    }

    public function signedDocument(): BelongsTo
    {
        return $this->belongsTo(Document::class, 'signedDocumentId', 'id');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(SignatureEnvelopeDocument::class, 'envelopeId', 'id');
    }

    public function signers(): HasMany
    {
        return $this->hasMany(SignatureSigner::class, 'envelopeId', 'id');
    }

    public function fields(): HasMany
    {
        return $this->hasMany(SignatureField::class, 'envelopeId', 'id');
    }

    public function artifacts(): HasMany
    {
        return $this->hasMany(SignatureArtifact::class, 'envelopeId', 'id');
    }

    public function evidences(): HasMany
    {
        return $this->hasMany(SignatureEvidence::class, 'envelopeId', 'id');
    }

    public function idPhotos(): HasMany
    {
        return $this->hasMany(SignatureIdPhoto::class, 'envelopeId', 'id');
    }
}
