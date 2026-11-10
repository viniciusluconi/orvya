<?php

namespace App\Models;

use App\Core\Database\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Tabela "ConsultationNote". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property string $id
 * @property string $tenantId
 * @property string $consultationId
 * @property string $contentHtml
 * @property string $authorId
 * @property \Illuminate\Support\Carbon $occurredAt
 */
class ConsultationNote extends Model
{
    protected $table = 'ConsultationNote';

    protected static ?string $idStrategy = 'cuid';

    protected static bool $tenantScoped = true;

    public $timestamps = false;

    protected $casts = [
        'occurredAt' => 'datetime',
    ];

    public function consultation(): BelongsTo
    {
        return $this->belongsTo(Consultation::class, 'consultationId', 'id');
    }
}
