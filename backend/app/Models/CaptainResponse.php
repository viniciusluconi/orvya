<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "CaptainResponse". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $assistantId
 * @property string $question
 * @property string $answer
 * @property string $status
 * @property string $source
 * @property string|null $documentId
 * @property bool $edited
 * @property string|null $approvedById
 * @property \Illuminate\Support\Carbon|null $approvedAt
 * @property mixed $embedding
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainResponse extends Model
{
    protected $table = 'CaptainResponse';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'edited' => 'boolean',
        'approvedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
