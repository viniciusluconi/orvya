<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "MonitoringTarget". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property bool $initialized
 * @property string $id
 * @property string $tenantId
 * @property string $monitoringId
 * @property string $matterId
 * @property string|null $instanceId
 * @property string $targetKey
 */
class MonitoringTarget extends Model
{
    protected $table = 'MonitoringTarget';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'initialized' => 'boolean',
    ];

    public function monitoring(): BelongsTo
    {
        return $this->belongsTo(ProcessMonitoring::class, 'monitoringId', 'id');
    }
}
