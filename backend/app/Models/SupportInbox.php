<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "SupportInbox". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $channel
 * @property string $name
 * @property string|null $websiteToken
 * @property string|null $hmacSecretEnc
 * @property bool $hmacMandatory
 * @property mixed $allowedDomains
 * @property bool $allowMobileWebview
 * @property mixed $settings
 * @property bool $enabled
 * @property int $position
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property string|null $captainAssistantId
 */
class SupportInbox extends Model
{
    protected $table = 'SupportInbox';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'hmacMandatory' => 'boolean',
        'allowedDomains' => JsonValue::class,
        'allowMobileWebview' => 'boolean',
        'settings' => JsonValue::class,
        'enabled' => 'boolean',
        'position' => 'integer',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function captainAssistant(): BelongsTo
    {
        return $this->belongsTo(CaptainAssistant::class, 'captainAssistantId', 'id');
    }

    public function conversations(): HasMany
    {
        return $this->hasMany(SupportConversation::class, 'inboxId', 'id');
    }

    public function contacts(): HasMany
    {
        return $this->hasMany(SupportContactInbox::class, 'inboxId', 'id');
    }
}
