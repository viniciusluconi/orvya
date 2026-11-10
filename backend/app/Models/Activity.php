<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Activity". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $type
 * @property string $title
 * @property string|null $titleItemId
 * @property string|null $description
 * @property string $status
 * @property int $priority
 * @property \Illuminate\Support\Carbon|null $startAt
 * @property \Illuminate\Support\Carbon|null $endAt
 * @property bool $allDay
 * @property \Illuminate\Support\Carbon|null $dueDate
 * @property string|null $location
 * @property string|null $modality
 * @property string|null $courthouse
 * @property string|null $courtRoom
 * @property string|null $meetingUrl
 * @property int|null $alertAmount
 * @property string|null $alertUnit
 * @property \Illuminate\Support\Carbon|null $alertAt
 * @property \Illuminate\Support\Carbon|null $alertSentAt
 * @property array $externalEmails
 * @property string|null $responsibleId
 * @property string|null $responsibleTeamId
 * @property string $createdById
 * @property string|null $taskListId
 * @property string|null $matterId
 * @property string|null $restrictedMatterId
 * @property string|null $consultationId
 * @property string|null $parentActivityId
 * @property string|null $kanbanBoardId
 * @property string|null $kanbanColumnId
 * @property int $kanbanPosition
 * @property string|null $recurrenceRule
 * @property \Illuminate\Support\Carbon|null $recurrenceUntil
 * @property string|null $recurrenceParentId
 * @property string|null $sourcePublicationId
 * @property string|null $sourceMovementId
 * @property \Illuminate\Support\Carbon|null $completedAt
 * @property string|null $completedById
 * @property string|null $completionResult
 * @property int $version
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 */
class Activity extends Model
{
    protected $table = 'Activity';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'priority' => 'integer',
        'startAt' => 'datetime',
        'endAt' => 'datetime',
        'allDay' => 'boolean',
        'dueDate' => 'date',
        'alertAmount' => 'integer',
        'alertAt' => 'datetime',
        'alertSentAt' => 'datetime',
        'externalEmails' => PgArray::class,
        'kanbanPosition' => 'integer',
        'recurrenceUntil' => 'datetime',
        'completedAt' => 'datetime',
        'version' => 'integer',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'deletedAt' => 'datetime',
    ];

    public function titleItem(): BelongsTo
    {
        return $this->belongsTo(ActivityTitleItem::class, 'titleItemId', 'id');
    }

    public function responsibleTeam(): BelongsTo
    {
        return $this->belongsTo(Team::class, 'responsibleTeamId', 'id');
    }

    public function taskList(): BelongsTo
    {
        return $this->belongsTo(TaskList::class, 'taskListId', 'id');
    }

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }

    public function restrictedMatter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'restrictedMatterId', 'id');
    }

    public function consultation(): BelongsTo
    {
        return $this->belongsTo(Consultation::class, 'consultationId', 'id');
    }

    public function kanbanColumn(): BelongsTo
    {
        return $this->belongsTo(KanbanColumn::class, 'kanbanColumnId', 'id');
    }

    public function participants(): HasMany
    {
        return $this->hasMany(ActivityParticipant::class, 'activityId', 'id');
    }

    public function attachments(): HasMany
    {
        return $this->hasMany(ActivityAttachment::class, 'activityId', 'id');
    }

    public function checklists(): HasMany
    {
        return $this->hasMany(Checklist::class, 'activityId', 'id');
    }

    public function comments(): HasMany
    {
        return $this->hasMany(Comment::class, 'activityId', 'id');
    }
}
