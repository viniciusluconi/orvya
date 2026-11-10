<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "Honorary". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $kind
 * @property string $description
 * @property \Illuminate\Support\Carbon|null $dueDate
 * @property string|null $value
 * @property string|null $successPct
 * @property bool $alertOnClose
 * @property bool $recurringMonthly
 * @property string $status
 * @property string|null $receivedValue
 * @property string|null $matterId
 * @property string|null $consultationId
 * @property string $clientId
 * @property string $responsibleId
 * @property string|null $billId
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 */
class Honorary extends Model
{
    protected $table = 'Honorary';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'dueDate' => 'date',
        'value' => DecimalValue::class,
        'successPct' => DecimalValue::class,
        'alertOnClose' => 'boolean',
        'recurringMonthly' => 'boolean',
        'receivedValue' => DecimalValue::class,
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
