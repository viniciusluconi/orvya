<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "ProviderCustomerLink". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $accountId
 * @property string $provider
 * @property string $contactId
 * @property string $externalCustomerId
 * @property \Illuminate\Support\Carbon $createdAt
 */
class ProviderCustomerLink extends Model
{
    protected $table = 'ProviderCustomerLink';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
    ];
}
