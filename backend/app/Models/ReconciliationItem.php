<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ReconciliationItem". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $runId
 * @property string|null $tenantId
 * @property string $type
 * @property string|null $asaasPaymentId
 * @property string|null $localRef
 * @property mixed|null $localSnapshot
 * @property mixed|null $remoteSnapshot
 * @property string $status
 * @property string|null $resolvedById
 * @property \Illuminate\Support\Carbon|null $resolvedAt
 * @property string|null $note
 * @property \Illuminate\Support\Carbon $createdAt
 */
class ReconciliationItem extends Model
{
    protected $table = 'ReconciliationItem';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'localSnapshot' => JsonValue::class,
        'remoteSnapshot' => JsonValue::class,
        'resolvedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];

    public function run(): BelongsTo
    {
        return $this->belongsTo(ReconciliationRun::class, 'runId', 'id');
    }
}
