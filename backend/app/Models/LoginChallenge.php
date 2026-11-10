<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "LoginChallenge". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tokenHash
 * @property string $email
 * @property string|null $userId
 * @property string|null $credentialHash
 * @property string|null $linkHash
 * @property string $codeHash
 * @property int $attempts
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property \Illuminate\Support\Carbon $createdAt
 */
class LoginChallenge extends Model
{
    protected $table = 'LoginChallenge';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'attempts' => 'integer',
        'expiresAt' => 'datetime',
        'createdAt' => 'datetime',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'userId', 'id');
    }
}
