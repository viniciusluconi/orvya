<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainAssistant". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $name
 * @property string $description
 * @property string $instructions
 * @property mixed $responseGuidelines
 * @property mixed $guardrails
 * @property bool $enabled
 * @property bool $isDefault
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainAssistant extends Model
{
    protected $table = 'CaptainAssistant';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'responseGuidelines' => JsonValue::class,
        'guardrails' => JsonValue::class,
        'enabled' => 'boolean',
        'isDefault' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
