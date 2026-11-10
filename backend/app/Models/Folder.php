<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Folder". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $name
 * @property string|null $number
 */
class Folder extends Model
{
    protected $table = 'Folder';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    public function matters(): HasMany
    {
        return $this->hasMany(Matter::class, 'folderId', 'id');
    }
}
