<?php

namespace App\Models;

use App\Core\Database\Casts\Binary;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "SignatureSigner". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $envelopeId
 * @property int $position
 * @property int $group
 * @property string $name
 * @property string|null $email
 * @property string|null $cpf
 * @property \Illuminate\Support\Carbon|null $birthDate
 * @property string $delivery
 * @property bool $requireEmailCode
 * @property bool $requireIdPhotos
 * @property string $status
 * @property string|null $tokenHash
 * @property string|null $tokenEnc
 * @property \Illuminate\Support\Carbon|null $tokenExpiresAt
 * @property \Illuminate\Support\Carbon|null $invitedAt
 * @property \Illuminate\Support\Carbon|null $lastInviteAt
 * @property \Illuminate\Support\Carbon|null $viewedAt
 * @property \Illuminate\Support\Carbon|null $signedAt
 * @property \Illuminate\Support\Carbon|null $refusedAt
 * @property string|null $refusalReason
 * @property string|null $signedIp
 * @property string|null $signedUserAgent
 * @property string|null $signedLocationStatus
 * @property float|null $signedLatitude
 * @property float|null $signedLongitude
 * @property float|null $signedLocationAccuracy
 * @property string|null $consentVersion
 * @property string|null $consentSha256
 * @property string|null $signatureImage
 * @property string|null $signatureImageSha256
 * @property string|null $initialsImage
 * @property string|null $initialsImageSha256
 * @property string|null $codeHash
 * @property \Illuminate\Support\Carbon|null $codeExpiresAt
 * @property int $codeAttempts
 * @property \Illuminate\Support\Carbon|null $codeSentAt
 * @property \Illuminate\Support\Carbon|null $codeVerifiedAt
 */
class SignatureSigner extends Model
{
    protected $table = 'SignatureSigner';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'position' => 'integer',
        'group' => 'integer',
        'birthDate' => 'date',
        'requireEmailCode' => 'boolean',
        'requireIdPhotos' => 'boolean',
        'tokenExpiresAt' => 'datetime',
        'invitedAt' => 'datetime',
        'lastInviteAt' => 'datetime',
        'viewedAt' => 'datetime',
        'signedAt' => 'datetime',
        'refusedAt' => 'datetime',
        'signedLatitude' => 'float',
        'signedLongitude' => 'float',
        'signedLocationAccuracy' => 'float',
        'signatureImage' => Binary::class,
        'initialsImage' => Binary::class,
        'codeExpiresAt' => 'datetime',
        'codeAttempts' => 'integer',
        'codeSentAt' => 'datetime',
        'codeVerifiedAt' => 'datetime',
    ];

    public function envelope(): BelongsTo
    {
        return $this->belongsTo(SignatureEnvelope::class, 'envelopeId', 'id');
    }

    public function fields(): HasMany
    {
        return $this->hasMany(SignatureField::class, 'signerId', 'id');
    }

    public function idPhotos(): HasMany
    {
        return $this->hasMany(SignatureIdPhoto::class, 'signerId', 'id');
    }
}
