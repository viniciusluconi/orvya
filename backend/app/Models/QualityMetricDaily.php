<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "QualityMetricDaily". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property \Illuminate\Support\Carbon $day
 * @property string $scope
 * @property string $scopeKey
 * @property string $metric
 * @property float $value
 * @property int $sample
 * @property \Illuminate\Support\Carbon $createdAt
 */
class QualityMetricDaily extends Model
{
    protected $table = 'QualityMetricDaily';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'day' => 'date',
        'value' => 'float',
        'sample' => 'integer',
        'createdAt' => 'datetime',
    ];
}
