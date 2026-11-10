<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "FinancialAccount". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $name
 * @property string $kind
 * @property bool $isDefault
 * @property bool $isActive
 * @property \Illuminate\Support\Carbon|null $startDate
 * @property string $openingBalance
 * @property string|null $bankCode
 * @property string|null $agency
 * @property string|null $accountNumber
 * @property string|null $managerContactId
 * @property string|null $chargeProvider
 * @property bool $chargeEnabled
 * @property string|null $chargeCredentialsEnc
 * @property string|null $chargeWalletId
 * @property string|null $chargeEnvironment
 * @property string|null $chargeKeyLast4
 * @property string|null $chargeStatus
 * @property string|null $chargeWebhookId
 * @property string|null $chargeWebhookTokenHash
 * @property \Illuminate\Support\Carbon|null $chargeCredentialedAt
 * @property \Illuminate\Support\Carbon|null $chargeLastCheckAt
 * @property \Illuminate\Support\Carbon|null $chargeLastEventAt
 * @property mixed|null $chargeSettings
 * @property string|null $chargeCertificateEnc
 * @property \Illuminate\Support\Carbon|null $chargeCertificateExpiresAt
 * @property string|null $chargeCertificateFingerprint
 * @property \Illuminate\Support\Carbon|null $chargeSyncedAt
 * @property string|null $chargeSyncFrom
 * @property \Illuminate\Support\Carbon|null $statementSyncedAt
 */
class FinancialAccount extends Model
{
    protected $table = 'FinancialAccount';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'isDefault' => 'boolean',
        'isActive' => 'boolean',
        'startDate' => 'date',
        'openingBalance' => DecimalValue::class,
        'chargeEnabled' => 'boolean',
        'chargeCredentialedAt' => 'datetime',
        'chargeLastCheckAt' => 'datetime',
        'chargeLastEventAt' => 'datetime',
        'chargeSettings' => JsonValue::class,
        'chargeCertificateExpiresAt' => 'datetime',
        'chargeSyncedAt' => 'datetime',
        'statementSyncedAt' => 'datetime',
    ];

    public function entries(): HasMany
    {
        return $this->hasMany(FinancialEntry::class, 'accountId', 'id');
    }
}
