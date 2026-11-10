<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "WorkerLease". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $name
 * @property string $holder
 * @property string $token
 * @property \Illuminate\Support\Carbon $acquiredAt
 * @property \Illuminate\Support\Carbon $expiresAt
 */
class WorkerLease extends Model
{
    protected $table = 'WorkerLease';

    protected $primaryKey = 'name';

    public $timestamps = false;

    protected $casts = [
        'acquiredAt' => 'datetime',
        'expiresAt' => 'datetime',
    ];
}
