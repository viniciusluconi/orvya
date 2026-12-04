<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "CaptainAssistant". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $name
 * @property string $description
 * @property string $model
 * @property mixed $config
 * @property mixed $responseGuidelines
 * @property mixed $guardrails
 * @property string|null $anthropicAgentId
 * @property int|null $anthropicAgentVersion
 * @property \Illuminate\Support\Carbon|null $syncedAt
 * @property string|null $syncError
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainAssistant extends Model
{
    protected $table = 'CaptainAssistant';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'config' => JsonValue::class,
        'responseGuidelines' => JsonValue::class,
        'guardrails' => JsonValue::class,
        'anthropicAgentVersion' => 'integer',
        'syncedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function inboxes(): HasMany
    {
        return $this->hasMany(SupportInbox::class, 'captainAssistantId', 'id');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(CaptainDocument::class, 'assistantId', 'id');
    }

    public function responses(): HasMany
    {
        return $this->hasMany(CaptainResponse::class, 'assistantId', 'id');
    }

    public function scenarios(): HasMany
    {
        return $this->hasMany(CaptainScenario::class, 'assistantId', 'id');
    }

    public function customTools(): HasMany
    {
        return $this->hasMany(CaptainCustomTool::class, 'assistantId', 'id');
    }

    public function mcpServers(): HasMany
    {
        return $this->hasMany(CaptainMcpServer::class, 'assistantId', 'id');
    }

    public function sessions(): HasMany
    {
        return $this->hasMany(CaptainSession::class, 'assistantId', 'id');
    }
}
