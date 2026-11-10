<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "ProviderCharge". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $accountId
 * @property string $provider
 * @property string $externalId
 * @property string|null $ref
 * @property string|null $contactId
 * @property string $status
 * @property string $billingType
 * @property string|null $carnetId
 * @property string $value
 * @property string|null $dueDate
 * @property string|null $paidAt
 * @property string|null $providerCreatedAt
 * @property string|null $payerName
 * @property string|null $payerDocument
 * @property mixed $payment
 * @property \Illuminate\Support\Carbon $syncedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class ProviderCharge extends Model
{
    protected $table = 'ProviderCharge';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'value' => DecimalValue::class,
        'payment' => JsonValue::class,
        'syncedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
