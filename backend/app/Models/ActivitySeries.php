<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "ActivitySeries". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $recurrenceRule
 * @property \Illuminate\Support\Carbon|null $recurrenceUntil
 * @property \Illuminate\Support\Carbon|null $startAt
 * @property \Illuminate\Support\Carbon|null $endAt
 * @property \Illuminate\Support\Carbon|null $dueDate
 * @property \Illuminate\Support\Carbon $lastAt
 * @property string|null $responsibleId
 * @property string|null $responsibleTeamId
 * @property string|null $matterId
 * @property string|null $restrictedMatterId
 * @property string|null $consultationId
 * @property mixed $template
 * @property \Illuminate\Support\Carbon|null $endedAt
 * @property \Illuminate\Support\Carbon|null $endedUntil
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class ActivitySeries extends Model
{
    protected $table = 'ActivitySeries';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'recurrenceUntil' => 'datetime',
        'startAt' => 'datetime',
        'endAt' => 'datetime',
        'dueDate' => 'date',
        'lastAt' => 'datetime',
        'template' => JsonValue::class,
        'endedAt' => 'datetime',
        'endedUntil' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
