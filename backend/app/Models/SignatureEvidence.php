<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SignatureEvidence". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $envelopeId
 * @property int $seq
 * @property string $type
 * @property string|null $actor
 * @property mixed $payload
 * @property string $text
 * @property string|null $ip
 * @property string|null $userAgent
 * @property \Illuminate\Support\Carbon $occurredAt
 * @property string $prevHash
 * @property string $hash
 */
class SignatureEvidence extends Model
{
    protected $table = 'SignatureEvidence';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'seq' => 'integer',
        'payload' => JsonValue::class,
        'occurredAt' => 'datetime',
    ];

    public function envelope(): BelongsTo
    {
        return $this->belongsTo(SignatureEnvelope::class, 'envelopeId', 'id');
    }
}
