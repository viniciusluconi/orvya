<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "ReconciliationRun". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $scope
 * @property string $status
 * @property \Illuminate\Support\Carbon $startedAt
 * @property \Illuminate\Support\Carbon|null $finishedAt
 * @property mixed|null $totals
 * @property string|null $error
 */
class ReconciliationRun extends Model
{
    protected $table = 'ReconciliationRun';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'startedAt' => 'datetime',
        'finishedAt' => 'datetime',
        'totals' => JsonValue::class,
    ];

    public function items(): HasMany
    {
        return $this->hasMany(ReconciliationItem::class, 'runId', 'id');
    }
}
