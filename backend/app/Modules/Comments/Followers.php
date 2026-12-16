<?php

namespace App\Modules\Comments;

use App\Models\RecordFollower;

/**
 * Quem segue o processo ou o atendimento ("Seguir"). Recebe os mesmos avisos do responsável: andamentos, publicações,
 * comentários e prazos e audiências. Quem deixou de ver o registro sai na entrega: os avisos levam o processo ou o
 * atendimento como escopo, e o `AlertsService` confere o acesso de cada destinatário.
 */
final class Followers
{
    /** @return list<string> */
    public static function ofMatter(string $tenantId, ?string $matterId): array
    {
        return $matterId ? RecordFollower::admin()->where('tenantId', $tenantId)->where('matterId', $matterId)->pluck('userId')->all() : [];
    }

    /** @return list<string> */
    public static function ofConsultation(string $tenantId, ?string $consultationId): array
    {
        return $consultationId ? RecordFollower::admin()->where('tenantId', $tenantId)->where('consultationId', $consultationId)->pluck('userId')->all() : [];
    }
}
