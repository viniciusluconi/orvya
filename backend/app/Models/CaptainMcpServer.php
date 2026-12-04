<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "CaptainMcpServer". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $assistantId
 * @property string $name
 * @property string $url
 * @property string|null $tokenEnc
 * @property string|null $anthropicVaultId
 * @property string|null $anthropicCredentialId
 * @property bool $enabled
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class CaptainMcpServer extends Model
{
    protected $table = 'CaptainMcpServer';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function assistant(): BelongsTo
    {
        return $this->belongsTo(CaptainAssistant::class, 'assistantId', 'id');
    }
}
