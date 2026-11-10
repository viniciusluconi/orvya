<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "Membership". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $userId
 * @property string $profile
 * @property bool $isAdmin
 * @property bool $canAccessFinancial
 * @property bool $canAccessHonoraries
 * @property string $status
 * @property bool $isCustomerPortal
 * @property string|null $contactId
 * @property string|null $invitedById
 * @property string|null $inviteTokenHash
 * @property \Illuminate\Support\Carbon|null $inviteExpiresAt
 * @property string|null $inviteName
 * @property \Illuminate\Support\Carbon|null $acceptedAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class Membership extends Model
{
    protected $table = 'Membership';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'isAdmin' => 'boolean',
        'canAccessFinancial' => 'boolean',
        'canAccessHonoraries' => 'boolean',
        'isCustomerPortal' => 'boolean',
        'inviteExpiresAt' => 'datetime',
        'acceptedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class, 'tenantId', 'id');
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'userId', 'id');
    }
}
