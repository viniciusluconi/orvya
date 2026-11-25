<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "AiCreditMovement". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $kind
 * @property int $amount
 * @property int $balanceAfter
 * @property string|null $bucketId
 * @property string|null $source
 * @property string|null $analysisId
 * @property string|null $analysisKind
 * @property string|null $userId
 * @property string|null $note
 * @property \Illuminate\Support\Carbon $createdAt
 */
class AiCreditMovement extends Model
{
    protected $table = 'AiCreditMovement';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'amount' => 'integer',
        'balanceAfter' => 'integer',
        'createdAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }
}
