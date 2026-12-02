<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "PlatformNotice". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $placement
 * @property string $title
 * @property string $imageUrl
 * @property string $text
 * @property int $fontSize
 * @property string $textColor
 * @property string $backgroundColor
 * @property string|null $icon
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property bool $dismissible
 * @property bool $hasButton
 * @property string $buttonText
 * @property string $buttonUrl
 * @property bool $enabled
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class PlatformNotice extends Model
{
    protected $table = 'PlatformNotice';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'fontSize' => 'integer',
        'expiresAt' => 'datetime',
        'dismissible' => 'boolean',
        'hasButton' => 'boolean',
        'enabled' => 'boolean',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function dismissals(): HasMany
    {
        return $this->hasMany(PlatformNoticeDismissal::class, 'noticeId', 'id');
    }
}
