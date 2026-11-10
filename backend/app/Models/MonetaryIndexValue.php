<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "MonetaryIndexValue". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $indexCode
 * @property \Illuminate\Support\Carbon $refDate
 * @property string $value
 * @property string $sourceRef
 * @property \Illuminate\Support\Carbon $fetchedAt
 */
class MonetaryIndexValue extends Model
{
    protected $table = 'MonetaryIndexValue';

    protected $primaryKey = 'indexCode';

    protected array $compositeKey = ['indexCode', 'refDate'];

    public $timestamps = false;

    protected $casts = [
        'refDate' => 'date',
        'fetchedAt' => 'datetime',
    ];

    public function index(): BelongsTo
    {
        return $this->belongsTo(MonetaryIndex::class, 'indexCode', 'code');
    }
}
