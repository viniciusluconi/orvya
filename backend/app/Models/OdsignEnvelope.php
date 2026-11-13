<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "OdsignEnvelope". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $odsignId
 * @property string $subject
 * @property string $status
 * @property string|null $statusLabel
 * @property string|null $senderName
 * @property string $recipientsText
 * @property mixed $recipients
 * @property int $progress
 * @property string|null $waitingFor
 * @property string $origin
 * @property string|null $contactId
 * @property string|null $matterId
 * @property string|null $signedDocumentId
 * @property bool|null $autoArchive
 * @property string|null $createdById
 * @property string|null $originalSha256
 * @property string|null $finalSha256
 * @property \Illuminate\Support\Carbon|null $sentAt
 * @property \Illuminate\Support\Carbon|null $completedAt
 * @property \Illuminate\Support\Carbon|null $voidedAt
 * @property \Illuminate\Support\Carbon|null $declinedAt
 * @property \Illuminate\Support\Carbon|null $expiresAt
 * @property \Illuminate\Support\Carbon|null $odsignUpdatedAt
 * @property mixed|null $detail
 * @property \Illuminate\Support\Carbon|null $lastSyncedAt
 * @property \Illuminate\Support\Carbon|null $deletedAt
 * @property string|null $deletedById
 * @property \Illuminate\Support\Carbon $createdAt
 * @property \Illuminate\Support\Carbon $updatedAt
 */
class OdsignEnvelope extends Model
{
    protected $table = 'OdsignEnvelope';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    const CREATED_AT = 'createdAt';

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'recipients' => JsonValue::class,
        'progress' => 'integer',
        'autoArchive' => 'boolean',
        'sentAt' => 'datetime',
        'completedAt' => 'datetime',
        'voidedAt' => 'datetime',
        'declinedAt' => 'datetime',
        'expiresAt' => 'datetime',
        'odsignUpdatedAt' => 'datetime',
        'detail' => JsonValue::class,
        'lastSyncedAt' => 'datetime',
        'deletedAt' => 'datetime',
        'createdAt' => 'datetime',
        'updatedAt' => 'datetime',
    ];

    public function contact(): BelongsTo
    {
        return $this->belongsTo(Contact::class, 'contactId', 'id');
    }

    public function matter(): BelongsTo
    {
        return $this->belongsTo(Matter::class, 'matterId', 'id');
    }

    public function signedDocument(): BelongsTo
    {
        return $this->belongsTo(Document::class, 'signedDocumentId', 'id');
    }
}
