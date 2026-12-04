<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "SupportContact". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $name
 * @property string|null $nameSource
 * @property string|null $profileName
 * @property string|null $email
 * @property string|null $phone
 * @property string|null $waId
 * @property string|null $bsuid
 * @property string|null $username
 * @property string|null $userId
 * @property string|null $userLink
 * @property string|null $identifier
 * @property mixed|null $customAttributes
 * @property \Illuminate\Support\Carbon|null $firstSeenAt
 * @property \Illuminate\Support\Carbon|null $lastSeenAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class SupportContact extends Model
{
    protected $table = 'SupportContact';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'customAttributes' => JsonValue::class,
        'firstSeenAt' => 'datetime',
        'lastSeenAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function conversations(): HasMany
    {
        return $this->hasMany(SupportConversation::class, 'contactId', 'id');
    }

    public function inboxes(): HasMany
    {
        return $this->hasMany(SupportContactInbox::class, 'contactId', 'id');
    }
}
