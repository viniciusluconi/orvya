<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "Partner". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $code
 * @property string $name
 * @property string $kind
 * @property string|null $couponCode
 * @property string|null $contactName
 * @property string|null $contactEmail
 * @property string|null $contactPhone
 * @property string|null $conditions
 * @property bool $isActive
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class Partner extends Model
{
    protected $table = 'Partner';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'isActive' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
