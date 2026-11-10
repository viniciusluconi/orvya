<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "CliTerminal". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $userId
 * @property string $id
 * @property string $name
 * @property \Illuminate\Support\Carbon $createdAt
 * @property bool $closing
 * @property \Illuminate\Support\Carbon|null $closedAt
 */
class CliTerminal extends Model
{
    protected $table = 'CliTerminal';

    protected $primaryKey = 'userId';

    protected array $compositeKey = ['userId', 'id'];

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
        'closing' => 'boolean',
        'closedAt' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'userId', 'id');
    }
}
