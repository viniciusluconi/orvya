<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "ProviderStatementLine". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $accountId
 * @property string $provider
 * @property string $source
 * @property string $externalId
 * @property string $direction
 * @property string $amount
 * @property \Illuminate\Support\Carbon $occurredAt
 * @property string|null $status
 * @property string|null $counterpartName
 * @property string|null $counterpartDocMasked
 * @property string|null $counterpartBank
 * @property string|null $description
 * @property string|null $txid
 * @property string|null $endToEndId
 * @property mixed|null $raw
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class ProviderStatementLine extends Model
{
    protected $table = 'ProviderStatementLine';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'amount' => DecimalValue::class,
        'occurredAt' => 'datetime',
        'raw' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
