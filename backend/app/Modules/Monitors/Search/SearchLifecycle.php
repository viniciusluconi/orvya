<?php

namespace App\Modules\Monitors\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\ProcessMonitoring;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Monitors\MonitorLocks;
use App\Modules\Monitors\SearchAttempt;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/**
 * Ciclo de vida de uma busca já criada: repetir, pausar, retomar e remover, e o "tentar de novo" de um vínculo de
 * monitoramento. Cada operação revalida permissão e situação sob a trava da linha.
 */
class SearchLifecycle
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private MonitorLocks $locks,
        private SearchAttempt $attempt,
        private AutoImport $autoImport,
        private SearchQueries $queries,
    ) {}

    public function retry(string $id): array
    {
        if (str_starts_with($id, 'monitoring:')) {
            return $this->retryMonitoring(substr($id, strlen('monitoring:')));
        }
        $row = LawsuitMonitor::query()->where('id', $id)->first();
        if (! $row) {
            throw Errors::notFound('Busca não encontrada.');
        }
        if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $row->createdById ?? ''])) {
            throw Errors::forbidden();
        }
        if ($row->pausedAt) {
            return $this->resume($id);
        }
        if (SearchAttempt::isPending($row->status)) {
            return $this->queries->detail($id);
        }
        if ($row->status !== 'FAILED') {
            throw Errors::conflict('SEARCH_ALREADY_FINISHED', 'Esta busca já foi concluída.');
        }
        $next = Db::tx(function () use ($id, $row) {
            $changed = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $row->tenantId)->where('status', 'FAILED')->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->update([
                'status' => 'QUEUED', 'creditsUsed' => 0, 'searchAttempt' => Database::raw('"searchAttempt" + 1'),
                'providerSearchId' => in_array($row->errorCode ?? '', ['UPSTREAM_ERROR', 'TIMEOUT', 'NETWORK_ERROR', 'RATE_LIMITED', 'SEARCH_INTERRUPTED'], true) ? $row->providerSearchId : null,
                'startedAt' => null, 'finishedAt' => null, 'errorCode' => null, 'errorMessage' => null,
            ]);
            if (! $changed) {
                throw Errors::conflict('SEARCH_ALREADY_RETRIED', 'Esta busca já está sendo repetida.');
            }

            return LawsuitMonitor::query()->where('id', $id)->where('tenantId', $row->tenantId)->firstOrFail();
        });
        $this->attempt->enqueueSearch($next->id, $next->searchAttempt);

        return $this->queries->detail($id);
    }

    private function lockSearch(string $id): LawsuitMonitor
    {
        $tenantId = Ctx::tenantId();
        $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
        $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->first();
        if (! $row) {
            throw Errors::notFound('Busca não encontrada.');
        }
        if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $row->createdById ?? ''])) {
            throw Errors::forbidden();
        }

        return $row;
    }

    public function pause(string $id): array
    {
        Db::tx(function () use ($id) {
            $row = $this->lockSearch($id);
            if ($row->pausedAt) {
                return;
            }
            if (! SearchAttempt::isPending($row->status) && ! $row->autoImportPending) {
                throw Errors::conflict('SEARCH_ALREADY_FINISHED', 'Esta busca já foi concluída.');
            }
            LawsuitMonitor::query()->where('id', $id)->update(['pausedAt' => Carbon::now(), 'searchAttempt' => Database::raw('"searchAttempt" + 1')]);
            $this->audit->log(['action' => 'lawsuitMonitor.pause', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');
        });

        return $this->queries->detail($id);
    }

    public function resume(string $id): array
    {
        $row = Db::tx(function () use ($id) {
            $current = $this->lockSearch($id);
            if (! $current->pausedAt) {
                return null;
            }
            $data = ['pausedAt' => null];
            if (SearchAttempt::isPending($current->status)) {
                $data += ['status' => 'QUEUED', 'startedAt' => null, 'finishedAt' => null];
            }
            $current->update($data);
            $this->audit->log(['action' => 'lawsuitMonitor.resume', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');

            return $current;
        });
        if ($row) {
            if (SearchAttempt::isPending($row->status)) {
                $this->attempt->enqueueSearch($row->id, $row->searchAttempt);
            }
            if ($row->autoImportPending) {
                $this->autoImport->enqueueAutoImports($row);
            }
        }

        return $this->queries->detail($id);
    }

    private function retryMonitoring(string $id): array
    {
        $tenantId = Ctx::tenantId();
        $this->limits->monitoringQuota();
        $row = ProcessMonitoring::query()->where('id', $id)->where('requested', true)->with('targets')->first();
        if (! $row) {
            throw Errors::notFound('Vínculo de monitoramento não encontrado.');
        }
        $visible = Matter::query()->whereIn('id', $row->targets->pluck('matterId')->all())->whereNull('deletedAt')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->get(['id', 'createdById', 'responsibleId']);
        if ($visible->isEmpty()) {
            throw Errors::notFound('Vínculo de monitoramento não encontrado.');
        }
        if (! $visible->contains(static fn ($matter) => Permissions::canEditRecord(Ctx::member(), $matter))) {
            throw Errors::forbidden();
        }
        if ($row->suspended) {
            throw Errors::planLimit('O monitoramento está suspenso pela cota. Libere uma vaga antes de tentar novamente.');
        }
        if ($row->signalAt && (! $row->lastCompleteAt || $row->signalAt->gt($row->lastCompleteAt))) {
            return $this->queries->detail('monitoring:'.$id);
        }
        $now = Carbon::now();
        Db::tx(function () use ($id, $tenantId, $row, $now) {
            $this->locks->advisoryLock($tenantId.':monitoring-quota');
            $changed = ProcessMonitoring::query()->where('id', $id)->where('tenantId', $tenantId)->where('requested', true)->where('suspended', false)->where('generation', $row->generation)->where('signalAt', $row->signalAt)
                ->update(['generation' => Database::raw('"generation" + 1'), 'signalAt' => $now, 'nextAttemptAt' => $now]);
            if (! $changed) {
                throw Errors::conflict('MONITORING_CHANGED', 'O monitoramento foi alterado. Atualize a lista e tente novamente.');
            }
            $this->audit->log(['action' => 'monitoring.retry', 'entity' => 'ProcessMonitoring', 'entityId' => $id], 'pgsql');
        });

        return $this->queries->detail('monitoring:'.$id);
    }

    public function remove(string $id): void
    {
        if (str_starts_with($id, 'monitoring:')) {
            throw Errors::rule('MONITORING_SEPARATE', 'Desative o monitoramento no cadastro do processo.');
        }
        Db::tx(function () use ($id) {
            $mon = $this->lockSearch($id);
            LawsuitMonitor::query()->where('id', $id)->where('tenantId', Ctx::tenantId())->delete();
            $this->audit->log(['action' => 'lawsuitMonitor.delete', 'entity' => 'LawsuitMonitor', 'entityId' => $id, 'before' => $mon->toArray()], 'pgsql');
        });
    }
}
