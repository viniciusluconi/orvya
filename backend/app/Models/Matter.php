<?php

namespace App\Models;

use App\Core\Database\Casts\DecimalValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Matter". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property int $recordNumber
 * @property string $type
 * @property string $title
 * @property string|null $folderId
 * @property string $status
 * @property string|null $instance
 * @property string|null $cnjNumber
 * @property string|null $courtId
 * @property string|null $courtDivision
 * @property string|null $courtBranch
 * @property string|null $courtForum
 * @property string|null $actionType
 * @property string|null $tribunalUrl
 * @property string|null $subject
 * @property string|null $notes
 * @property string|null $claimValue
 * @property string|null $convictionValue
 * @property \Illuminate\Support\Carbon|null $distributedAt
 * @property string|null $responsibleId
 * @property string|null $responsibleTeamId
 * @property string $createdById
 * @property string $visibility
 * @property string|null $teamId
 * @property bool $isImportant
 * @property bool $judicialSecrecy
 * @property bool $isMonitored
 * @property string|null $monitorStatus
 * @property \Illuminate\Support\Carbon|null $lastMovementAt
 * @property \Illuminate\Support\Carbon|null $closedAt
 * @property string|null $parentMatterId
 * @property bool $honoraryBannerDismissed
 * @property string|null $fromConsultationId
 * @property int $version
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 * @property array $tagIds
 */
class Matter extends Model
{
    protected $table = 'Matter';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'recordNumber' => 'integer',
        'claimValue' => DecimalValue::class,
        'convictionValue' => DecimalValue::class,
        'distributedAt' => 'date',
        'isImportant' => 'boolean',
        'judicialSecrecy' => 'boolean',
        'isMonitored' => 'boolean',
        'lastMovementAt' => 'datetime',
        'closedAt' => 'datetime',
        'honoraryBannerDismissed' => 'boolean',
        'version' => 'integer',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'deletedAt' => 'datetime',
        'tagIds' => PgArray::class,
    ];

    public function debtCalculations(): HasMany
    {
        return $this->hasMany(DebtCalculation::class, 'matterId', 'id');
    }

    public function contactMessages(): HasMany
    {
        return $this->hasMany(ContactMessage::class, 'matterId', 'id');
    }

    public function rgpsCalculations(): HasMany
    {
        return $this->hasMany(RgpsCalculation::class, 'matterId', 'id');
    }

    public function folder(): BelongsTo
    {
        return $this->belongsTo(Folder::class, 'folderId', 'id');
    }

    public function responsibleTeam(): BelongsTo
    {
        return $this->belongsTo(Team::class, 'responsibleTeamId', 'id');
    }

    public function parentMatter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'parentMatterId', 'id');
    }

    public function attached(): HasMany
    {
        return $this->hasMany(Matter::class, 'parentMatterId', 'id');
    }

    public function parties(): HasMany
    {
        return $this->hasMany(MatterParty::class, 'matterId', 'id');
    }

    public function instances(): HasMany
    {
        return $this->hasMany(MatterInstance::class, 'matterId', 'id');
    }

    public function movements(): HasMany
    {
        return $this->hasMany(Movement::class, 'matterId', 'id');
    }

    public function demands(): HasMany
    {
        return $this->hasMany(Demand::class, 'matterId', 'id');
    }

    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class, 'matterId', 'id');
    }

    public function consultations(): HasMany
    {
        return $this->hasMany(Consultation::class, 'matterId', 'id');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(Document::class, 'matterId', 'id');
    }

    public function honoraries(): HasMany
    {
        return $this->hasMany(Honorary::class, 'matterId', 'id');
    }

    public function expenses(): HasMany
    {
        return $this->hasMany(Expense::class, 'matterId', 'id');
    }

    public function entries(): HasMany
    {
        return $this->hasMany(FinancialEntry::class, 'matterId', 'id');
    }

    public function restrictedActivities(): HasMany
    {
        return $this->hasMany(Activity::class, 'restrictedMatterId', 'id');
    }

    public function restrictedConsultations(): HasMany
    {
        return $this->hasMany(Consultation::class, 'restrictedMatterId', 'id');
    }

    public function restrictedDocuments(): HasMany
    {
        return $this->hasMany(Document::class, 'restrictedMatterId', 'id');
    }

    public function odsignEnvelopes(): HasMany
    {
        return $this->hasMany(OdsignEnvelope::class, 'matterId', 'id');
    }
}
