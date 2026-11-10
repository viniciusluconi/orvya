<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Model;

/**
 * Tabela "WebhookEvent". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $provider
 * @property string $externalId
 * @property string $eventType
 * @property mixed $payload
 * @property string $scope
 * @property string|null $tenantId
 * @property string|null $accountId
 * @property string $status
 * @property \Illuminate\Support\Carbon|null $eventCreatedAt
 * @property \Illuminate\Support\Carbon|null $lastAttemptAt
 * @property string|null $paymentRef
 * @property \Illuminate\Support\Carbon $receivedAt
 * @property \Illuminate\Support\Carbon|null $processedAt
 * @property string|null $error
 * @property int $attempts
 */
class WebhookEvent extends Model
{
    protected $table = 'WebhookEvent';

    protected static ?string $idStrategy = 'cuid';

    public $timestamps = false;

    protected $casts = [
        'payload' => JsonValue::class,
        'eventCreatedAt' => 'datetime',
        'lastAttemptAt' => 'datetime',
        'receivedAt' => 'datetime',
        'processedAt' => 'datetime',
        'attempts' => 'integer',
    ];
}
