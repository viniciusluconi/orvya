<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "ActivityTitleItem". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $type
 * @property string $name
 * @property string|null $defaultDescription
 */
class ActivityTitleItem extends Model
{
    protected $table = 'ActivityTitleItem';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class, 'titleItemId', 'id');
    }
}
