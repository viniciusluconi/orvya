<?php

namespace App\Models;

use App\Core\Database\Model;

/**
 * Tabela "SiteHitDaily". Gerado por scripts/tools/generate-models.mjs a partir de schema.prisma; não editar.
 *
 * @property \Illuminate\Support\Carbon $day
 * @property string $kind
 * @property string $path
 * @property string $button
 * @property string $utmSource
 * @property string $utmMedium
 * @property string $utmCampaign
 * @property string $clickType
 * @property string $referrerDomain
 * @property int $count
 */
class SiteHitDaily extends Model
{
    protected $table = 'SiteHitDaily';

    protected $primaryKey = 'day';

    protected array $compositeKey = ['day', 'kind', 'path', 'button', 'utmSource', 'utmMedium', 'utmCampaign', 'clickType', 'referrerDomain'];

    public $timestamps = false;

    protected $casts = [
        'day' => 'date',
        'count' => 'integer',
    ];
}
