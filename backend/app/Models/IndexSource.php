<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "IndexSource". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $code
 * @property string $name
 * @property string|null $homepage
 */
class IndexSource extends Model
{
    protected $table = 'IndexSource';

    protected $primaryKey = 'code';

    public $timestamps = false;

    public function indices(): HasMany
    {
        return $this->hasMany(MonetaryIndex::class, 'sourceCode', 'code');
    }
}
