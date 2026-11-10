<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "PlatformNoticeDismissal". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $noticeId
 * @property string $userId
 * @property \Illuminate\Support\Carbon $createdAt
 */
class PlatformNoticeDismissal extends Model
{
    protected $table = 'PlatformNoticeDismissal';

    protected $primaryKey = 'noticeId';

    protected array $compositeKey = ['noticeId', 'userId'];

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'createdAt' => 'datetime',
    ];

    public function notice(): BelongsTo
    {
        return $this->belongsTo(PlatformNotice::class, 'noticeId', 'id');
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'userId', 'id');
    }
}
