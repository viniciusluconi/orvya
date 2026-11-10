<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "PublicCollectionUse". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $collectionId
 * @property string $source
 * @property string $numberDigits
 * @property string|null $tenantId
 * @property string $kind
 * @property bool $reused
 * @property bool $captchaAvoided
 * @property \Illuminate\Support\Carbon $collectedAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class PublicCollectionUse extends Model
{
    protected $table = 'PublicCollectionUse';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'reused' => 'boolean',
        'captchaAvoided' => 'boolean',
        'collectedAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
