<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "Publication". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $searchId
 * @property string $source
 * @property \Illuminate\Support\Carbon $publishedAt
 * @property string|null $journal
 * @property string $content
 * @property string|null $cnjNumber
 * @property string|null $communicationType
 * @property string $status
 * @property string|null $matterId
 * @property string|null $treatedById
 * @property \Illuminate\Support\Carbon|null $treatedAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class Publication extends Model
{
    protected $table = 'Publication';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'publishedAt' => 'datetime',
        'treatedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
