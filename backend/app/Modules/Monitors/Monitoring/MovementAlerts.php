<?php

namespace App\Modules\Monitors\Monitoring;

use App\Core\Context\Ctx;
use App\Core\Shared\CourtHearings;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\TeamMember;
use App\Models\UserPreference;
use App\Modules\Alerts\AlertsService;
use App\Modules\Comments\Followers;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Avisos de novo andamento: quem recebe, o texto e a entrega — dentro ou fora da transação da coleta. Usado tanto pela
 * importação de um resultado de busca (`Search/`) quanto pela coleta contínua (`MonitoringCollector`).
 */
class MovementAlerts
{
    public function __construct(private AlertsService $alerts) {}

    /** @param list<array<string, mixed>> $fresh @return list<array<string, mixed>> */
    public static function freshSinceKnown(array $fresh, Carbon $known): array
    {
        $since = $known->getTimestampMs() - 86_400_000;

        return array_values(array_filter($fresh, static fn ($m) => Carbon::parse($m['occurredAt'])->getTimestampMs() > $since));
    }

    /**
     * Processo já acompanhado: o que é anterior ao primeiro andamento gravado é o começo do histórico, que o tribunal só
     * mostrou agora, e não novidade.
     *
     * @param  list<array<string, mixed>>  $fresh
     * @return list<array<string, mixed>>
     */
    public static function freshSinceFirst(array $fresh, ?string $firstAt): array
    {
        if ($firstAt === null) {
            return $fresh;
        }
        $first = Carbon::parse($firstAt, 'UTC')->getTimestampMs();

        return array_values(array_filter($fresh, static fn ($m) => Carbon::parse($m['occurredAt'])->getTimestampMs() >= $first));
    }

    /** @param list<array<string, mixed>> $fresh */
    public static function movementNoticeBody(array $fresh): string
    {
        usort($fresh, static fn ($a, $b) => Carbon::parse($b['occurredAt'])->getTimestampMs() <=> Carbon::parse($a['occurredAt'])->getTimestampMs());

        return $fresh !== [] ? CourtHearings::courtMovementText($fresh[0]['contentHtml']) : '';
    }

    private function movementNotice(string $tenantId, array $notice): array
    {
        return [
            'tenantId' => $tenantId,
            'category' => 'MOVEMENT',
            'prefKey' => 'movements',
            'email' => true,
            'title' => $notice['count'] === 1 ? 'Novo andamento recebido' : "{$notice['count']} novos andamentos recebidos",
            'body' => $notice['body'],
            'link' => "/app/matters/{$notice['matter']->id}?tab=events&movementId={$notice['movementIds'][0]}",
            'movement' => ['matterId' => $notice['matter']->id, 'movementIds' => $notice['movementIds']],
        ];
    }

    public function notifyMovements(string $tenantId, array $notice): int
    {
        try {
            return $this->alerts->notify($this->movementRecipients($tenantId, $notice['matter']), $this->movementNotice($tenantId, $notice));
        } catch (Throwable) {
            Log::warning("Não foi possível notificar os andamentos do processo {$notice['matter']->id}.");

            return 0;
        }
    }

    /** Dentro de `Db::adminTx`: uma falha desfaz a coleta inteira. */
    public function notifyMovementsInTransaction(string $tenantId, array $notice, array &$afterCommit): int
    {
        return $this->alerts->notifyInTransaction($this->movementRecipients($tenantId, $notice['matter']), $this->movementNotice($tenantId, $notice), 'admin', $afterCommit);
    }

    /** Recuperação (CLI monitoring:recover-alerts): avisa andamentos automáticos que ficaram sem alerta. Repetir não duplica. */
    public function recoverMovementAlerts(Carbon $createdFrom, Carbon $createdTo, Carbon $occurredSince, bool $apply): array
    {
        $rows = Movement::admin()->where('source', 'AUTOMATIC')->where('createdAt', '>=', $createdFrom)->where('createdAt', '<', $createdTo)->where('occurredAt', '>=', $occurredSince)
            ->get(['id', 'tenantId', 'matterId', 'occurredAt', 'contentHtml']);
        $groups = $rows->groupBy(static fn ($row) => $row->tenantId.':'.$row->matterId);
        $matters = 0;
        $alerts = 0;
        foreach ($groups as $fresh) {
            $first = $fresh->first();
            $matter = Matter::admin()->where('id', $first->matterId)->where('tenantId', $first->tenantId)->whereNull('deletedAt')->where('status', 'ACTIVE')->first();
            if (! $matter) {
                continue;
            }
            $matters++;
            if (! $apply) {
                continue;
            }
            $list = $fresh->map(static fn ($row) => ['id' => $row->id, 'occurredAt' => $row->occurredAt, 'contentHtml' => $row->contentHtml])->all();
            $alerts += Ctx::runAsTenant($first->tenantId, fn () => $this->notifyMovements($first->tenantId, ['matter' => $matter, 'count' => count($list), 'body' => self::movementNoticeBody($list), 'movementIds' => array_column($list, 'id')]));
        }

        return ['movements' => $rows->count(), 'matters' => $matters, 'alerts' => $alerts];
    }

    /** Responsável, quem segue o processo e, conforme "Alertas › Andamentos" no perfil, envolvidos e todos os públicos. */
    private function movementRecipients(string $tenantId, Matter $matter): array
    {
        // Usuário responsável ou, quando o processo é de uma equipe, os membros dela.
        $recipients = Js::truthy($matter->responsibleId)
            ? [$matter->responsibleId => true]
            : array_fill_keys(TeamMember::admin()->where('tenantId', $tenantId)->where('teamId', $matter->responsibleTeamId)->pluck('userId')->all(), true);
        // Quem segue o processo recebe como o responsável; o AlertsService confere se ainda o vê.
        foreach (Followers::ofMatter($tenantId, $matter->id) as $follower) {
            $recipients[$follower] = true;
        }
        $team = $matter->teamId ? TeamMember::admin()->where('tenantId', $tenantId)->where('teamId', $matter->teamId)->pluck('userId')->all() : [];
        $activities = Activity::admin()->where('tenantId', $tenantId)->where('matterId', $matter->id)->whereNull('deletedAt')->distinct()->get(['responsibleId', 'responsibleTeamId']);
        $teamIds = $activities->pluck('responsibleTeamId')->filter()->unique()->values()->all();
        $activityTeams = $teamIds !== [] ? TeamMember::admin()->where('tenantId', $tenantId)->whereIn('teamId', $teamIds)->pluck('userId')->all() : [];
        $involved = array_flip(array_filter([$matter->createdById, ...$team, ...$activities->pluck('responsibleId')->all(), ...$activityTeams]));
        $members = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->pluck('userId')->all();
        foreach (UserPreference::admin()->whereIn('userId', $members)->get(['userId', 'notificationPrefs']) as $pref) {
            $scope = is_array($pref->notificationPrefs) ? ($pref->notificationPrefs['movementsScope'] ?? null) : null;
            if ((Js::truthy($scope['involved'] ?? null) && isset($involved[$pref->userId])) || (Js::truthy($scope['allPublic'] ?? null) && $matter->visibility === 'PUBLIC')) {
                $recipients[$pref->userId] = true;
            }
        }

        return array_keys($recipients);
    }
}
