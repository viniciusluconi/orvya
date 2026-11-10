<?php

namespace App\Models;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Casts\PgArray;
use App\Core\Database\Model;

/**
 * Tabela "AcquisitionVisitor". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property bool $consentDecided
 * @property bool $analytics
 * @property bool $marketing
 * @property mixed|null $context
 * @property mixed|null $intent
 * @property \Illuminate\Support\Carbon $expiresAt
 * @property \Illuminate\Support\Carbon $updatedAt
 * @property \Illuminate\Support\Carbon|null $signupStartedAt
 * @property \Illuminate\Support\Carbon|null $signupCompletedAt
 * @property array $stages
 */
class AcquisitionVisitor extends Model
{
    protected $table = 'AcquisitionVisitor';

    const CREATED_AT = null;

    const UPDATED_AT = 'updatedAt';

    protected $casts = [
        'consentDecided' => 'boolean',
        'analytics' => 'boolean',
        'marketing' => 'boolean',
        'context' => JsonValue::class,
        'intent' => JsonValue::class,
        'expiresAt' => 'datetime',
        'updatedAt' => 'datetime',
        'signupStartedAt' => 'datetime',
        'signupCompletedAt' => 'datetime',
        'stages' => PgArray::class,
    ];
}
