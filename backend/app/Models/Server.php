<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Server". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $name
 * @property string $hostname
 * @property string $agentUrl
 * @property string $agentKeyId
 * @property string|null $agentSecretEnc
 * @property bool $isPrimary
 * @property bool $isActive
 * @property string $status
 * @property string|null $agentVersion
 * @property string|null $os
 * @property string|null $kernel
 * @property int|null $cpuCount
 * @property \Illuminate\Support\Carbon|null $lastSeenAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class Server extends Model
{
    protected $table = 'Server';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'isPrimary' => 'boolean',
        'isActive' => 'boolean',
        'cpuCount' => 'integer',
        'lastSeenAt' => 'datetime',
        'createdAt' => 'datetime',
    ];

    public function metrics(): HasMany
    {
        return $this->hasMany(ServerMetric::class, 'serverId', 'id');
    }
}
