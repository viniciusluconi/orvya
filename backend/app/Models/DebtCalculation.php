<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "DebtCalculation". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $createdById
 * @property string|null $matterId
 * @property string|null $contactId
 * @property string $description
 * @property \Illuminate\Support\Carbon $updateDate
 * @property string $indexCode
 * @property bool $deflate
 * @property mixed $interestRule
 * @property mixed $penalty
 * @property mixed $attorneyFee
 * @property string $article523
 * @property string|null $freeFieldDescription
 * @property string|null $freeFieldValue
 * @property string $status
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class DebtCalculation extends Model
{
    protected $table = 'DebtCalculation';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'updateDate' => 'date',
        'deflate' => 'boolean',
        'interestRule' => JsonValue::class,
        'penalty' => JsonValue::class,
        'attorneyFee' => JsonValue::class,
        'freeFieldValue' => DecimalValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }

    public function createdBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'createdById', 'id');
    }

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }

    public function contact(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'contactId', 'id');
    }

    public function index(): BelongsTo
    {
        return $this->belongsTo(MonetaryIndex::class, 'indexCode', 'code');
    }

    public function items(): HasMany
    {
        return $this->hasMany(DebtCalculationItem::class, 'calculationId', 'id');
    }

    public function results(): HasMany
    {
        return $this->hasMany(DebtCalculationResult::class, 'calculationId', 'id');
    }
}
