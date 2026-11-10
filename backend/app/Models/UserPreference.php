<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "UserPreference". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $userId
 * @property string $timezone
 * @property mixed $notificationPrefs
 * @property mixed $widgetsConfig
 * @property array $helpTipsSeen
 * @property mixed $onboardingState
 * @property string $icalToken
 */
class UserPreference extends Model
{
    protected $table = 'UserPreference';

    protected $primaryKey = 'userId';

    public $timestamps = false;

    protected $casts = [
        'notificationPrefs' => JsonValue::class,
        'widgetsConfig' => JsonValue::class,
        'helpTipsSeen' => PgArray::class,
        'onboardingState' => JsonValue::class,
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class, 'userId', 'id');
    }
}
