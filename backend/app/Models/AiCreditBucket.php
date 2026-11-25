<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "AiCreditBucket". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $source
 * @property int $amount
 * @property int $remaining
 * @property string|null $periodKey
 * @property string|null $invoiceId
 * @property \Illuminate\Support\Carbon|null $expiresAt
 * @property \Illuminate\Support\Carbon|null $revokedAt
 * @property string|null $note
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class AiCreditBucket extends Model
{
    protected $table = 'AiCreditBucket';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'amount' => 'integer',
        'remaining' => 'integer',
        'expiresAt' => 'datetime',
        'revokedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }
}
