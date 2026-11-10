<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "OpsHttpCheck". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $name
 * @property string $url
 * @property string $method
 * @property int $expectedStatus
 * @property string|null $keyword
 * @property int $timeoutMs
 * @property int $intervalSeconds
 * @property bool $checkTls
 * @property bool $isActive
 * @property \Illuminate\Support\Carbon $createdAt
 */
class OpsHttpCheck extends Model
{
    protected $table = 'OpsHttpCheck';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'expectedStatus' => 'integer',
        'timeoutMs' => 'integer',
        'intervalSeconds' => 'integer',
        'checkTls' => 'boolean',
        'isActive' => 'boolean',
        'createdAt' => 'datetime',
    ];
}
