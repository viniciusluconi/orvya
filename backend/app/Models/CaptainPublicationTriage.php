<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainPublicationTriage". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $publicationId
 * @property string $status
 * @property bool $automatic
 * @property string|null $urgency
 * @property mixed|null $result
 * @property mixed $notes
 * @property string|null $model
 * @property string|null $error
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainPublicationTriage extends Model
{
    protected $table = 'CaptainPublicationTriage';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'automatic' => 'boolean',
        'result' => JsonValue::class,
        'notes' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
