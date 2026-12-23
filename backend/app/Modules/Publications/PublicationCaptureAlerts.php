<?php

namespace App\Modules\Publications;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Models\Matter;
use App\Models\Publication;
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
        foreach (Publication::admin()->where('alertPending', true)->distinct()->orderBy('tenantId')->pluck('tenantId') as $tenantId) {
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
                ->get(['id', 'status', 'matterId', 'alertUserIds', 'alertedUserIds']);
            $told = $this->announce($tenantId, $rows->where('status', 'RECEIVED'), $afterCommit);
            foreach ($rows as $row) {
                $row->update(['alertPending' => false, 'alertedUserIds' => array_values(array_unique([...($row->alertedUserIds ?? []), ...($told[$row->id] ?? [])]))]);
            }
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
                $followers[$row->matterId] ??= Followers::ofMatter($tenantId, $row->matterId);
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
            // Com o processo no aviso, quem o segue e deixou de vê-lo fica de fora.
            $notify($byMatter[$matterId], static fn (int $count) => [
                'title' => ($count === 1 ? 'Nova publicação' : "$count novas publicações")." no processo $title",
                'link' => "/app/matters/$matterId?tab=events",
                'matterId' => $matterId,
            ]);
        }

        return $told;
    }
}
