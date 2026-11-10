<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "SignatureField". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property string $id
 * @property string $envelopeId
 * @property string $signerId
 * @property string $type
 * @property int $page
 * @property float $x
 * @property float $y
 * @property float $w
 * @property float $h
 * @property bool $required
 * @property string|null $label
 * @property string|null $value
 * @property \Illuminate\Support\Carbon|null $filledAt
 */
class SignatureField extends Model
{
    protected $table = 'SignatureField';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'page' => 'integer',
        'x' => 'float',
        'y' => 'float',
        'w' => 'float',
        'h' => 'float',
        'required' => 'boolean',
        'filledAt' => 'datetime',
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
