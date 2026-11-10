<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "Expense". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $kind
 * @property \Illuminate\Support\Carbon $date
 * @property string $value
 * @property string $description
 * @property array $attachmentKeys
 * @property string $status
 * @property string|null $matterId
 * @property string|null $consultationId
 * @property string $clientId
 * @property string $responsibleId
 * @property string|null $billId
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 */
class Expense extends Model
{
    protected $table = 'Expense';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'date' => 'date',
        'value' => DecimalValue::class,
        'attachmentKeys' => PgArray::class,
        'createdAt' => 'datetime',
        'deletedAt' => 'datetime',
    ];

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }

    public function consultation(): BelongsTo
    {
        return $this->belongsTo(Consultation::class, 'consultationId', 'id');
    }

    public function client(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'clientId', 'id');
    }

    public function bill(): BelongsTo
    {
        return $this->belongsTo(Bill::class, 'billId', 'id');
    }
}
