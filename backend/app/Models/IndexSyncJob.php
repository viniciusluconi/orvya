<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "IndexSyncJob". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $indexCode
 * @property string $trigger
 * @property \Illuminate\Support\Carbon $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 * @property string $status
 * @property string|null $requestUrl
 * @property string|null $payloadSha256
 * @property int $rowsInserted
 * @property int $rowsRevised
 * @property string|null $error
 */
class IndexSyncJob extends Model
{
    protected $table = 'IndexSyncJob';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
        'rowsInserted' => 'integer',
        'rowsRevised' => 'integer',
    ];

    public function index(): BelongsTo
    {
        return $this->belongsTo(MonetaryIndex::class, 'indexCode', 'code');
    }
}
