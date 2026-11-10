<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "InstallationState". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property int $id
 * @property \Illuminate\Support\Carbon|null $completedAt
 * @property string|null $firstSuperAdminId
 * @property string|null $firstTenantId
 * @property string|null $installTokenHash
 * @property \Illuminate\Support\Carbon|null $installTokenCreatedAt
 */
class InstallationState extends Model
{
    protected $table = 'InstallationState';

    protected $keyType = 'int';

    public $timestamps = false;

    protected $casts = [
        'id' => 'integer',
        'completedAt' => 'datetime',
        'installTokenCreatedAt' => 'datetime',
    ];
}
