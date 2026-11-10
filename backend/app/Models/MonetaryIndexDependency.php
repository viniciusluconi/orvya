<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "MonetaryIndexDependency". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $indexCode
 * @property string $dependsOn
 */
class MonetaryIndexDependency extends Model
{
    protected $table = 'MonetaryIndexDependency';

    protected $primaryKey = 'indexCode';

    protected array $compositeKey = ['indexCode', 'dependsOn'];

    public $timestamps = false;

    public function index(): BelongsTo
    {
        return $this->belongsTo(MonetaryIndex::class, 'indexCode', 'code');
    }

    public function source(): BelongsTo
    {
        return $this->belongsTo(MonetaryIndex::class, 'dependsOn', 'code');
    }
}
