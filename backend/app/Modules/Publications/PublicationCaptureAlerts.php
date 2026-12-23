<?php

namespace App\Modules\Publications;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\TeamMember;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Comments\Followers;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Avisos da captura do DJEN. O serviço que captura só grava, no mesmo commit das publicações, que há aviso a entregar e a
 * quem (`Publication.alertPending` e `alertUserIds`); a entrega sai daqui, lendo o banco. Antes, os avisos vinham na
 * resposta da rodada: se ela caísse ou passasse de 30 minutos, as publicações já gravadas nunca mais avisavam ninguém.
 */
class PublicationCaptureAlerts
{
    public function __construct(private AlertsService $alerts) {}

    /**
     * Entrega o que está na fila, um escritório por transação: os avisos e a saída da fila entram no mesmo commit. O
     * escritório cuja entrega falhar continua na fila para a próxima rodada, sem prender os demais.
     */
    public function deliver(): void
    {
        $offices = Publication::admin()->where('alertPending', true)->distinct()->pluck('tenantId')
            ->merge(PublicationSearch::admin()->where('unreadablePending', '>', 0)->pluck('tenantId'))->unique()->sort();
        foreach ($offices as $tenantId) {
            try {
                Ctx::runAsTenant($tenantId, fn () => $this->deliverOffice($tenantId));
            } catch (Throwable $error) {
                Log::error("Avisos da captura de publicações do escritório $tenantId não entregues: ".$error->getMessage());
            }
        }
    }

    private function deliverOffice(string $tenantId): void
    {
        // Quem segue o processo é avisado pelo vínculo: ele precisa existir mesmo que a rodada tenha caído antes de fazê-lo.
        PublicationLink::linkPublicationsToMatters($tenantId);
        $afterCommit = [];
        Db::adminTx(function () use ($tenantId, &$afterCommit) {
            $rows = Publication::admin()->where('tenantId', $tenantId)->where('alertPending', true)->orderBy('id')->lockForUpdate()
                ->get(['id', 'status', 'searchId', 'matterId', 'cnjNumber', 'treatedById', 'canceledAt', 'cancelReason', 'alertUserIds', 'alertedUserIds']);
            $told = $this->announce($tenantId, $rows->where('status', 'RECEIVED')->whereNull('canceledAt'), $afterCommit);
            foreach ($rows->where('status', '!=', 'EXCLUDED')->whereNotNull('canceledAt') as $row) {
                $this->announceCancellation($tenantId, $row, $afterCommit);
            }
            foreach ($rows as $row) {
                $row->update(['alertPending' => false, 'alertedUserIds' => array_values(array_unique([...($row->alertedUserIds ?? []), ...($told[$row->id] ?? [])]))]);
            }
            $this->announceUnreadable($tenantId, $afterCommit);
        });
        foreach ($afterCommit as $after) {
            try {
                $after();
            } catch (Throwable $error) {
                Log::warning("Aviso da captura de publicações do escritório $tenantId depois da gravação: ".$error->getMessage());
            }
        }
    }

    /**
     * Um aviso por pessoa, com o total: dos destinatários das pesquisas e, por processo, de quem o segue.
     *
     * @param  Collection<int, Publication>  $rows
     * @param  list<callable>  $afterCommit
     * @return array<string, list<string>> publicação → quem foi avisado dela agora
     */
    private function announce(string $tenantId, Collection $rows, array &$afterCommit): array
    {
        $told = [];
        $byUser = [];
        $byMatter = [];
        $followers = [];
        foreach ($rows as $row) {
            $known = $row->alertedUserIds ?? [];
            $told[$row->id] = array_values(array_diff(array_unique($row->alertUserIds ?? []), $known));
            foreach ($told[$row->id] as $userId) {
                $byUser[$userId][] = $row->id;
            }
            if ($row->matterId) {
                $followers[$row->matterId] ??= $this->followersWhoSee($tenantId, $row->matterId);
                foreach (array_diff($followers[$row->matterId], $known, $told[$row->id]) as $userId) {
                    $byMatter[$row->matterId][$userId][] = $row->id;
                    $told[$row->id][] = $userId;
                }
            }
        }
        $notify = function (array $byUser, callable $input) use ($tenantId, &$afterCommit): void {
            $groups = [];
            foreach ($byUser as $userId => $ids) {
                $groups[implode(',', $ids)][] = (string) $userId;
            }
            foreach ($groups as $key => $userIds) {
                $ids = explode(',', $key);
                $this->alerts->notifyInTransaction($userIds, $input(count($ids)) + [
                    'tenantId' => $tenantId, 'category' => 'PUBLICATION', 'prefKey' => 'publications', 'email' => true, 'publicationIds' => $ids,
                ], 'admin', $afterCommit);
            }
        };
        $notify($byUser, static fn (int $count) => [
            'title' => $count === 1 ? '1 nova publicação recebida' : "$count novas publicações recebidas",
            'body' => 'Acesse Publicações para tratar as publicações recebidas.',
            'link' => '/app/publications',
        ]);
        $matters = $byMatter === [] ? [] : Matter::admin()->where('tenantId', $tenantId)->whereIn('id', array_keys($byMatter))->whereNull('deletedAt')->pluck('title', 'id')->all();
        foreach ($matters as $matterId => $title) {
            $notify($byMatter[$matterId], static fn (int $count) => [
                'title' => ($count === 1 ? 'Nova publicação' : "$count novas publicações")." no processo $title",
                'link' => "/app/matters/$matterId?tab=events",
                'matterId' => $matterId,
            ]);
        }

        return $told;
    }

    /**
     * Comunicação que o DJEN devolveu sem identificador ou data: não há como gravá-la, e quem recebe as publicações precisa
     * conferi-la na fonte. O serviço conta cada uma só na primeira vez que a encontra (`unreadablePending`).
     *
     * @param  list<callable>  $afterCommit
     */
    private function announceUnreadable(string $tenantId, array &$afterCommit): void
    {
        $searches = PublicationSearch::admin()->where('tenantId', $tenantId)->where('unreadablePending', '>', 0)->orderBy('id')->lockForUpdate()->get(['id', 'name', 'recipientIds', 'unreadablePending']);
        foreach ($searches as $search) {
            $one = $search->unreadablePending === 1;
            $this->alerts->notifyInTransaction($search->recipientIds, [
                'tenantId' => $tenantId, 'category' => 'PUBLICATION', 'prefKey' => 'publications', 'important' => true, 'email' => true,
                'title' => $one ? '1 comunicação do DJEN não pôde ser lida' : "{$search->unreadablePending} comunicações do DJEN não puderam ser lidas",
                'body' => ($one ? 'Ela chegou sem identificador ou data e não entrou' : 'Elas chegaram sem identificador ou data e não entraram')
                    ." em Publicações. Consulte “{$search->name}” em comunica.pje.jus.br para não perder um prazo.",
                'link' => '/app/publications',
            ], 'admin', $afterCommit);
            $search->update(['unreadablePending' => 0]);
        }
    }

    /**
     * Quem segue o processo e o vê: só ele é avisado e entra em `alertedUserIds`. Quem não o vê não soube da publicação e
     * não pode saber do processo pelo aviso do cancelamento dela.
     *
     * @return list<string>
     */
    private function followersWhoSee(string $tenantId, string $matterId): array
    {
        $userIds = Followers::ofMatter($tenantId, $matterId);
        $matter = $userIds === [] ? null : Matter::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->find($matterId);
        if (! $matter) {
            return [];
        }
        $teams = TeamMember::admin()->where('tenantId', $tenantId)->whereIn('userId', $userIds)->get(['userId', 'teamId']);

        return Membership::admin()->where('tenantId', $tenantId)->whereIn('userId', $userIds)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->get(['userId', 'profile', 'isAdmin', 'canAccessFinancial', 'canAccessHonoraries'])
            ->filter(static fn ($m) => Permissions::canViewMatter(MemberCtx::from($m, $teams->where('userId', $m->userId)->pluck('teamId')->values()->all()), $matter))
            ->pluck('userId')->values()->all();
    }

    /**
     * Cancelada no DJEN depois de capturada: avisa quem já sabia dela e quem responde pelas atividades em aberto que ela
     * originou, e registra o cancelamento nessas atividades e no andamento do processo. Nada é excluído nem concluído: se o
     * prazo ainda vale, quem decide é o advogado. A dispensada só avisa pelas atividades: quem a dispensou já a tirou do
     * caminho, mas o andamento continua no processo.
     *
     * @param  list<callable>  $afterCommit
     */
    private function announceCancellation(string $tenantId, Publication $row, array &$afterCommit): void
    {
        $date = $row->canceledAt->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y');
        $reason = rtrim(trim((string) $row->cancelReason), '.');
        $cause = $reason !== '' ? " Motivo: $reason." : '';
        $note = (string) Db::admin()->selectOne('SELECT publication_cancel_note("canceledAt", "cancelReason") AS n FROM "Publication" WHERE id = ? AND "tenantId" = ?', [$row->id, $tenantId])->n;
        $notice = ['tenantId' => $tenantId, 'important' => true, 'email' => true];
        // Gravada antes da fila de avisos: sem o registro de quem soube, vale quem recebe pela pesquisa.
        $known = $row->alertUserIds === null
            ? (PublicationSearch::admin()->where('tenantId', $tenantId)->where('id', $row->searchId)->first(['recipientIds'])->recipientIds ?? [])
            : array_intersect($row->alertedUserIds ?? [], $row->alertUserIds);
        $direct = $row->status === 'REJECTED' ? [] : [...$known, $row->treatedById];
        $notice += [
            'category' => 'PUBLICATION',
            'prefKey' => 'publications',
            'title' => 'Publicação cancelada no DJEN'.($row->cnjNumber ? ': processo '.Validators::formatCnj($row->cnjNumber) : ''),
            'body' => "Cancelada em $date.$cause",
        ];
        $this->alerts->notifyInTransaction($direct, ['link' => "/app/publications/{$row->id}"] + $notice, 'admin', $afterCommit);
        // Quem soube por seguir o processo recebe pelo processo: o acesso a ele é conferido de novo na entrega.
        $followers = $row->status === 'REJECTED' ? [] : array_values(array_diff($row->alertedUserIds ?? [], $direct));
        if ($row->matterId && $followers !== []) {
            $this->alerts->notifyInTransaction($followers, ['link' => "/app/matters/{$row->matterId}?tab=events", 'matterId' => $row->matterId] + $notice, 'admin', $afterCommit);
        }
        $activities = Activity::admin()->where('tenantId', $tenantId)->where('sourcePublicationId', $row->id)->where('status', 'OPEN')->whereNull('deletedAt')->lockForUpdate()
            ->get(['id', 'type', 'title', 'description', 'version', 'responsibleId', 'responsibleTeamId']);
        foreach ($activities as $activity) {
            $activity->update(['description' => $activity->description.$note, 'version' => $activity->version + 1]);
            $this->alerts->notifyInTransaction(ActivityUtils::responsibleUserIds($activity->responsibleId, $activity->responsibleTeamId), [
                'category' => ActivityUtils::ALERT_CATEGORY_OF[$activity->type],
                'prefKey' => ActivityUtils::PREF_KEY_OF[$activity->type],
                'title' => 'Publicação cancelada no DJEN: confira “'.mb_substr($activity->title, 0, 120).'”',
                'body' => "A publicação que originou esta atividade foi cancelada em $date.$cause Confira se ela ainda é necessária.",
                'link' => ActivityUtils::activityLink($activity->id, $activity->type),
                'activityId' => $activity->id,
            ] + $notice, 'admin', $afterCommit);
        }
        $movement = Movement::admin()->where('tenantId', $tenantId)->where('source', 'PUBLICATION')->where('sourceKey', "publication:{$row->id}")->first(['id', 'contentHtml']);
        // O andamento criado já com o cancelamento, no vínculo feito depois dele, traz a nota.
        if ($movement && ! str_contains($movement->contentHtml, $note)) {
            $movement->update(['contentHtml' => $note.$movement->contentHtml]);
        }
    }
}
