<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "FinancialCategory". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $name
 * @property string $color
 * @property string|null $parentId
 * @property bool $allowsEntries
 * @property bool $isSystem
 * @property string|null $defaultFor
 * @property string $status
 */
class FinancialCategory extends Model
{
    protected $table = 'FinancialCategory';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'allowsEntries' => 'boolean',
        'isSystem' => 'boolean',
    ];

    public function entries(): HasMany
    {
        return $this->hasMany(FinancialEntry::class, 'categoryId', 'id');
    }
}
