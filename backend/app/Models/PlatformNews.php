<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "PlatformNews". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $title
 * @property string $category
 * @property string $body
 * @property \Illuminate\Support\Carbon|null $publishedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class PlatformNews extends Model
{
    protected $table = 'PlatformNews';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'publishedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
