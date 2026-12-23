<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ContactNotification". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $contactId
 * @property string $type
 * @property string $email
 * @property \Illuminate\Support\Carbon|null $lastSentAt
 * @property mixed|null $sentHearings
 * @property array $mergedIds
 * @property bool $isActive
 * @property \Illuminate\Support\Carbon $createdAt
 */
class ContactNotification extends Model
{
    protected $table = 'ContactNotification';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = null;

    protected $casts = [
        'lastSentAt' => 'datetime',
        'sentHearings' => JsonValue::class,
        'mergedIds' => PgArray::class,
        'isActive' => 'boolean',
        'createdAt' => 'datetime',
    ];

    public function contact(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'contactId', 'id');
    }
}
