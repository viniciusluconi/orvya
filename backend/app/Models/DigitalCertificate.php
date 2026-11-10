<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "DigitalCertificate". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $label
 * @property string $storageKey
 * @property string $passwordEnc
 * @property string|null $oabUf
 * @property string|null $oabNumber
 * @property \Illuminate\Support\Carbon|null $expiresAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class DigitalCertificate extends Model
{
    protected $table = 'DigitalCertificate';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'expiresAt' => 'datetime',
        'createdAt' => 'datetime',
    ];
}
