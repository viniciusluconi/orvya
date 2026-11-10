<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;

/**
 * Tabela "Transfer". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $fromAccountId
 * @property string $toAccountId
 * @property \Illuminate\Support\Carbon $date
 * @property string $value
 * @property string|null $documentNumber
 * @property string $description
 * @property string $responsibleId
 * @property \Illuminate\Support\Carbon $createdAt
 */
class Transfer extends Model
{
    protected $table = 'Transfer';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'date' => 'date',
        'value' => DecimalValue::class,
        'createdAt' => 'datetime',
    ];
}
