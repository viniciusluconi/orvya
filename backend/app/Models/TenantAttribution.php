<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Model;

/**
 * Tabela "TenantAttribution". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string|null $userId
 * @property \Illuminate\Support\Carbon|null $measurementDisabledAt
 * @property string $channel
 * @property string|null $utmSource
 * @property string|null $utmMedium
 * @property string|null $utmCampaign
 * @property string|null $utmTerm
 * @property string|null $utmContent
 * @property string|null $utmId
 * @property string|null $gclid
 * @property string|null $gbraid
 * @property string|null $wbraid
 * @property string|null $fbclid
 * @property string|null $msclkid
 * @property string|null $partnerCode
 * @property string|null $referralCode
 * @property string|null $couponCode
 * @property string|null $landingPage
 * @property string|null $referrerDomain
 * @property \Illuminate\Support\Carbon|null $arrivedAt
 * @property \Illuminate\Support\Carbon $signupAt
 * @property \Illuminate\Support\Carbon|null $trialStartedAt
 * @property \Illuminate\Support\Carbon|null $importedAt
 * @property int|null $importedMatters
 * @property \Illuminate\Support\Carbon|null $firstTreatedAt
 * @property \Illuminate\Support\Carbon|null $firstPaidAt
 * @property string|null $firstPaidCents
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class TenantAttribution extends Model
{
    protected $table = 'TenantAttribution';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'measurementDisabledAt' => 'datetime',
        'arrivedAt' => 'datetime',
        'signupAt' => 'datetime',
        'trialStartedAt' => 'datetime',
        'importedAt' => 'datetime',
        'importedMatters' => 'integer',
        'firstTreatedAt' => 'datetime',
        'firstPaidAt' => 'datetime',
        'firstPaidCents' => BigIntString::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
