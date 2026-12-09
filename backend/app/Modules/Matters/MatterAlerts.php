<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Cuid;
use App\Core\Services\EventsService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Alert;
use App\Models\Membership;
use App\Models\TeamMember;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\PushService;
use Throwable;

/** Avisos do processo: grava o alerta de quem pode vê-lo, publica no tempo real e enfileira o push. */
class MatterAlerts
{
    public function __construct(
        private EventsService $events,
        private PushService $push,
    ) {}

    /**
     * Avisos sobre o processo `matter` (inclusive excluído): só para vínculos ativos que o veem. Responsável de
     * atividade ou honorário não ganha acesso ao processo restrito, e o título iria no aviso.
     *
     * @param  list<string>  $candidates
     * @param  array{category: string, title: string, body?: ?string, link?: ?string, important?: bool, prefKey?: string}  $a  `prefKey`: preferência de Meu perfil › Notificações que pode desligar o aviso
     */
    public function createAlerts(array $candidates, array $a, mixed $matter): void
    {
        if ($candidates === []) {
            return;
        }
        $tenantId = Ctx::tenantId();
        $members = Membership::admin()->where('tenantId', $tenantId)->whereIn('userId', $candidates)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))
            ->get(['userId', 'profile', 'isAdmin', 'canAccessFinancial', 'canAccessHonoraries']);
        $teamId = data_get($matter, 'teamId');
        $inTeam = Js::truthy($teamId) ? array_flip(TeamMember::query()->where('teamId', $teamId)->whereIn('userId', $candidates)->pluck('userId')->all()) : [];
        $userIds = [];
        foreach ($members as $member) {
            if (Permissions::canViewMatter(MemberCtx::from($member, isset($inTeam[$member->userId]) ? [$teamId] : []), $matter)) {
                $userIds[] = $member->userId;
            }
        }
        if (Js::truthy($a['prefKey'] ?? null)) {
            $userIds = AlertsService::withInApp($userIds, $a['prefKey']);
        }
        if ($userIds === []) {
            return;
        }
        $alertIds = array_combine($userIds, array_map(static fn () => Cuid::generate(), $userIds));
        Alert::insertRows(array_map(static fn ($userId) => ['id' => $alertIds[$userId], 'tenantId' => $tenantId, 'userId' => $userId, 'category' => $a['category'], 'title' => $a['title'], 'body' => $a['body'] ?? null, 'link' => $a['link'] ?? null, 'important' => Js::truthy($a['important'] ?? null)], $userIds));
        // O push que abre o processo reconfere o acesso a ele no envio. O da exclusão (sem link) só reconfere o vínculo: o
        // processo já saiu e o acesso foi conferido acima.
        $scope = ['prefKey' => $a['prefKey'] ?? null, 'matterId' => Js::truthy($a['link'] ?? null) ? data_get($matter, 'id') : null];
        foreach ($userIds as $userId) {
            try {
                $this->events->publish($userId, 'alert.created', ['category' => $a['category'], 'title' => $a['title'], 'link' => $a['link'] ?? null]);
            } catch (Throwable) {
                // Tempo real é melhor esforço.
            }
            $this->push->queue($tenantId, $userId, [$alertIds[$userId]], $scope);
        }
    }
}
