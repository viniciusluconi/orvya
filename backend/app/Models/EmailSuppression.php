<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "EmailSuppression". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $email
 * @property string $reason
 * @property string|null $detail
 * @property int $bounceCount
 * @property \Illuminate\Support\Carbon $lastEventAt
 * @property \Illuminate\Support\Carbon|null $suppressedUntil
 * @property bool $active
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class EmailSuppression extends Model
{
    protected $table = 'EmailSuppression';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'bounceCount' => 'integer',
        'lastEventAt' => 'datetime',
        'suppressedUntil' => 'datetime',
        'active' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
