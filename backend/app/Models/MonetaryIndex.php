<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "MonetaryIndex". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $code
 * @property string $label
 * @property string $role
 * @property string $periodicity
 * @property string $unit
 * @property string $sourceCode
 * @property string $sourceRef
 * @property string|null $fallbackRef
 * @property \Illuminate\Support\Carbon $firstDate
 * @property \Illuminate\Support\Carbon|null $coveredThrough
 * @property bool $autoSync
 * @property int $revisionWindowDays
 * @property int $seriesVersion
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class MonetaryIndex extends Model
{
    protected $table = 'MonetaryIndex';

    protected $primaryKey = 'code';

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'firstDate' => 'date',
        'coveredThrough' => 'date',
        'autoSync' => 'boolean',
        'revisionWindowDays' => 'integer',
        'seriesVersion' => 'integer',
        'updatedAt' => 'datetime',
    ];

    public function source(): BelongsTo
    {
        return $this->belongsTo(IndexSource::class, 'sourceCode', 'code');
    }

    public function values(): HasMany
    {
        return $this->hasMany(MonetaryIndexValue::class, 'indexCode', 'code');
    }

    public function derivedFrom(): HasMany
    {
        return $this->hasMany(MonetaryIndexDependency::class, 'indexCode', 'code');
    }

    public function dependents(): HasMany
    {
        return $this->hasMany(MonetaryIndexDependency::class, 'dependsOn', 'code');
    }

    public function syncJobs(): HasMany
    {
        return $this->hasMany(IndexSyncJob::class, 'indexCode', 'code');
    }

    public function calculations(): HasMany
    {
        return $this->hasMany(DebtCalculation::class, 'indexCode', 'code');
    }
}
