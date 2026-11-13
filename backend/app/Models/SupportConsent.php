<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "SupportConsent". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $phone
 * @property string $purpose
 * @property bool $granted
 * @property string $source
 * @property string|null $userId
 * @property string|null $textVersion
 * @property \Illuminate\Support\Carbon $changedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SupportConsent extends Model
{
    protected $table = 'SupportConsent';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'granted' => 'boolean',
        'changedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
