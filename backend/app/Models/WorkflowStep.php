<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "WorkflowStep". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $workflowId
 * @property int $position
 * @property string $type
 * @property string $title
 * @property int $offsetSign
 * @property int $offsetDays
 * @property bool $businessDays
 * @property string $baseDate
 * @property int $priority
 * @property string $responsibleMode
 * @property string|null $responsibleUserId
 */
class WorkflowStep extends Model
{
    protected $table = 'WorkflowStep';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'position' => 'integer',
        'offsetSign' => 'integer',
        'offsetDays' => 'integer',
        'businessDays' => 'boolean',
        'priority' => 'integer',
    ];

    public function workflow(): BelongsTo
    {
        return $this->belongsTo(Workflow::class, 'workflowId', 'id');
    }
}
