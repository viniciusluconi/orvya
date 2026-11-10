<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "ProcessMonitoring". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $cnjNumber
 * @property bool $requested
 * @property bool $suspended
 * @property \Illuminate\Support\Carbon $enabledAt
 * @property int $generation
 * @property \Illuminate\Support\Carbon $nextAttemptAt
 * @property \Illuminate\Support\Carbon|null $lastCompleteAt
 * @property \Illuminate\Support\Carbon|null $lastAttemptAt
 * @property string|null $lastError
 * @property string|null $lastSource
 * @property bool $initialized
 * @property \Illuminate\Support\Carbon|null $signalAt
 * @property \Illuminate\Support\Carbon|null $auditedAt
 */
class ProcessMonitoring extends Model
{
    protected $table = 'ProcessMonitoring';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'requested' => 'boolean',
        'suspended' => 'boolean',
        'enabledAt' => 'datetime',
        'generation' => 'integer',
        'nextAttemptAt' => 'datetime',
        'lastCompleteAt' => 'datetime',
        'lastAttemptAt' => 'datetime',
        'initialized' => 'boolean',
        'signalAt' => 'datetime',
        'auditedAt' => 'datetime',
    ];

    public function targets(): HasMany
    {
        return $this->hasMany(MonitoringTarget::class, 'monitoringId', 'id');
    }
}
