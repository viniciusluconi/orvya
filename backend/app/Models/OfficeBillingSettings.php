<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "OfficeBillingSettings". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $tenantId
 * @property int $nextInvoiceNumber
 * @property string|null $serviceType
 * @property string|null $notes
 * @property mixed $taxes
 * @property bool $simplesNacional
 */
class OfficeBillingSettings extends Model
{
    protected $table = 'OfficeBillingSettings';

    protected $primaryKey = 'tenantId';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'nextInvoiceNumber' => 'integer',
        'taxes' => JsonValue::class,
        'simplesNacional' => 'boolean',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }
}
