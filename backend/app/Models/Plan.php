<?php

namespace App\Models;

use App\Core\Database\Casts\BigIntString;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * Tabela "Plan". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $code
 * @property string $name
 * @property string|null $description
 * @property string|null $audience
 * @property bool $isPublic
 * @property bool $isActive
 * @property int $sortOrder
 * @property string|null $highlightTag
 * @property int $trialDays
 * @property int $maxSignatureSends
 * @property int $maxUsers
 * @property string $storageBytes
 * @property int $monitoredLawsuits
 * @property int $publicationNames
 * @property bool $whatsappEnabled
 * @property mixed $features
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class Plan extends Model
{
    protected $table = 'Plan';

    protected static ?string $idStrategy = 'cuid';

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'isPublic' => 'boolean',
        'isActive' => 'boolean',
        'sortOrder' => 'integer',
        'trialDays' => 'integer',
        'maxSignatureSends' => 'integer',
        'maxUsers' => 'integer',
        'storageBytes' => BigIntString::class,
        'monitoredLawsuits' => 'integer',
        'publicationNames' => 'integer',
        'whatsappEnabled' => 'boolean',
        'features' => JsonValue::class,
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function prices(): HasMany
    {
        return $this->hasMany(PlanPrice::class, 'planId', 'id');
    }

    public function addons(): HasMany
    {
        return $this->hasMany(PlanAddon::class, 'planId', 'id');
    }

    public function subscriptions(): HasMany
    {
        return $this->hasMany(Subscription::class, 'planId', 'id');
    }
}
