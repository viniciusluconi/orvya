<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SignatureIdPhoto". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $envelopeId
 * @property string $signerId
 * @property string $side
 * @property string $storageKey
 * @property string $sha256
 * @property string $mimeType
 * @property int $size
 * @property \Illuminate\Support\Carbon $uploadedAt
 * @property mixed|null $analysis
 */
class SignatureIdPhoto extends Model
{
    protected $table = 'SignatureIdPhoto';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'size' => 'integer',
        'uploadedAt' => 'datetime',
        'analysis' => JsonValue::class,
    ];

    public function envelope(): BelongsTo
    {
        return $this->belongsTo(SignatureEnvelope::class, 'envelopeId', 'id');
    }

    public function signer(): BelongsTo
    {
        return $this->belongsTo(SignatureSigner::class, 'signerId', 'id');
    }
}
