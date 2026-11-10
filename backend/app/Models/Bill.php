<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Bill". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property int $number
 * @property string $clientId
 * @property \Illuminate\Support\Carbon $issueDate
 * @property \Illuminate\Support\Carbon $dueDate
 * @property string $grossValue
 * @property mixed $taxes
 * @property string $netValue
 * @property string $status
 * @property \Illuminate\Support\Carbon|null $paidAt
 * @property string|null $entryId
 * @property string|null $chargeProvider
 * @property string|null $chargeExternalId
 * @property string|null $chargeStatus
 * @property \Illuminate\Support\Carbon|null $chargeLastEventAt
 * @property string|null $chargeUrl
 * @property string|null $boletoUrl
 * @property string|null $identificationField
 * @property string|null $pixPayload
 * @property string|null $notes
 * @property \Illuminate\Support\Carbon $createdAt
 */
class Bill extends Model
{
    protected $table = 'Bill';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'number' => 'integer',
        'issueDate' => 'date',
        'dueDate' => 'date',
        'grossValue' => DecimalValue::class,
        'taxes' => JsonValue::class,
        'netValue' => DecimalValue::class,
        'paidAt' => 'datetime',
        'chargeLastEventAt' => 'datetime',
        'createdAt' => 'datetime',
    ];

    public function client(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'clientId', 'id');
    }

    public function honoraries(): HasMany
    {
        return $this->hasMany(Honorary::class, 'billId', 'id');
    }

    public function expenses(): HasMany
    {
        return $this->hasMany(Expense::class, 'billId', 'id');
    }
}
