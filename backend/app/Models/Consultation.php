<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Consultation". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $subject
 * @property string $status
 * @property string|null $matterId
 * @property string|null $restrictedMatterId
 * @property array $clientIds
 * @property string $responsibleId
 * @property string $createdById
 * @property \Illuminate\Support\Carbon|null $closedAt
 * @property \Illuminate\Support\Carbon|null $lastNoteAt
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 * @property array $tagIds
 * @property string|null $waitingOn
 * @property \Illuminate\Support\Carbon|null $waitingSince
 * @property \Illuminate\Support\Carbon|null $waitingAlertedAt
 */
class Consultation extends Model
{
    protected $table = 'Consultation';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'clientIds' => PgArray::class,
        'closedAt' => 'datetime',
        'lastNoteAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
        'deletedAt' => 'datetime',
        'tagIds' => PgArray::class,
        'waitingSince' => 'datetime',
        'waitingAlertedAt' => 'datetime',
    ];

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }

    public function restrictedMatter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'restrictedMatterId', 'id');
    }

    public function notes(): HasMany
    {
        return $this->hasMany(ConsultationNote::class, 'consultationId', 'id');
    }

    public function activities(): HasMany
    {
        return $this->hasMany(Activity::class, 'consultationId', 'id');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(Document::class, 'consultationId', 'id');
    }

    public function honoraries(): HasMany
    {
        return $this->hasMany(Honorary::class, 'consultationId', 'id');
    }

    public function expenses(): HasMany
    {
        return $this->hasMany(Expense::class, 'consultationId', 'id');
    }
}
