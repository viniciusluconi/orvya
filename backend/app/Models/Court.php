<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "Court". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $code
 * @property string $name
 * @property string $kind
 * @property string|null $uf
 */
class Court extends Model
{
    protected $table = 'Court';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;
}
