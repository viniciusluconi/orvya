<?php

namespace App\Modules\Alerts;

use App\Core\Shared\CourtHearings;

/** Grupos de avisos de andamentos (movement-notifications.ts). */
final class MovementNotifications
{
    /**
     * Recebe os andamentos do mais recente para o mais antigo. A audiência mantém seu próprio aviso, importante,
     * mesmo depois de a sugestão ser tratada, para preservar leitura e vínculo com o texto original.
     *
     * @param  list<string>  $movementIds
     * @param  iterable<array{id: string, contentHtml: string}|object>  $movements
     * @return list<array{key: string, movementIds: list<string>, important: bool, title: string, body: ?string, link: ?string}>
     */
    public static function movementNotificationGroups(string $matterId, array $movementIds, iterable $movements): array
    {
        $ids = [];
        foreach ($movementIds as $id) {
            $ids[$id] = true;
        }
        $rows = [];
        foreach ($movements as $movement) {
            $rows[] = ['id' => data_get($movement, 'id'), 'contentHtml' => (string) data_get($movement, 'contentHtml')];
        }
        $individual = array_values(array_filter($rows, static fn (array $m) => isset($ids[$m['id']]) && CourtHearings::detectCourtHearing($m['contentHtml']) !== null));
        $hearingIds = array_flip(array_column($individual, 'id'));
        $ordinaryIds = array_values(array_filter(array_keys($ids), static fn ($id) => ! isset($hearingIds[$id])));
        $groups = [];
        if ($ordinaryIds !== [] || $ids === []) {
            $groups[] = ['key' => "matter:$matterId", 'movementIds' => $ordinaryIds, 'important' => false];
        }
        foreach ($individual as $m) {
            $groups[] = ['key' => "movement:{$m['id']}", 'movementIds' => [$m['id']], 'important' => true];
        }

        return array_map(static function (array $group) use ($rows, $matterId) {
            $latest = null;
            foreach ($rows as $m) {
                if (in_array($m['id'], $group['movementIds'], true)) {
                    $latest = $m;
                    break;
                }
            }
            $count = count($group['movementIds']);

            return $group + [
                'title' => $count > 1 ? "$count novos andamentos recebidos" : 'Novo andamento recebido',
                'body' => $latest ? CourtHearings::courtMovementText($latest['contentHtml']) : null,
                'link' => $latest ? "/app/matters/$matterId?tab=events&movementId={$latest['id']}" : null,
            ];
        }, $groups);
    }
}
