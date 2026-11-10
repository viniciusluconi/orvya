<?php

namespace App\Models;

use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;

/**
 * Tabela "ProcessChangeSignal". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $numberDigits
 * @property \Illuminate\Support\Carbon $day
 * @property array $operations
 * @property string|null $court
 * @property string|null $instance
 * @property string|null $status
 * @property \Illuminate\Support\Carbon|null $statusAt
 * @property string|null $phase
 * @property string|null $organ
 * @property int|null $organCode
 * @property int|null $classCode
 * @property int|null $subjectCode
 * @property \Illuminate\Support\Carbon $createdAt
 */
class ProcessChangeSignal extends Model
{
    protected $table = 'ProcessChangeSignal';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'day' => 'date',
        'operations' => PgArray::class,
        'statusAt' => 'datetime',
        'organCode' => 'integer',
        'classCode' => 'integer',
        'subjectCode' => 'integer',
        'createdAt' => 'datetime',
    ];
}
