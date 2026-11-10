<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "Holiday". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string|null $tenantId
 * @property \Illuminate\Support\Carbon $date
 * @property string $name
 * @property string $scope
 * @property string|null $uf
 * @property string|null $city
 */
class Holiday extends Model
{
    protected $table = 'Holiday';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'date' => 'date',
    ];
}
