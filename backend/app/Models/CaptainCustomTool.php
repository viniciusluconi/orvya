<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "CaptainCustomTool". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $assistantId
 * @property string $slug
 * @property string $title
 * @property string $description
 * @property string $endpointUrl
 * @property string $httpMethod
 * @property mixed $headers
 * @property string $authType
 * @property string|null $authHeader
 * @property string|null $authSecretEnc
 * @property mixed $params
 * @property string|null $requestTemplate
 * @property string|null $responseTemplate
 * @property bool $enabled
 * @property string|null $createdById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainCustomTool extends Model
{
    protected $table = 'CaptainCustomTool';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'headers' => JsonValue::class,
        'params' => JsonValue::class,
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];
}
