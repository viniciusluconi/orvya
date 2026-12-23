<?php

namespace App\Modules\Monitors\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Modules\Alerts\AlertsService;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtDataUtils;
use App\Modules\Matters\CourtLink;
use App\Modules\Monitors\MonitorLocks;
use App\Modules\Monitors\Schemas;
use App\Modules\Monitors\SearchAttempt;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Execução de uma busca (job `monitors.search`): consulta a fonte por número ou por OAB, mescla os resultados sob lock
 * a cada lote, avisa quem pediu no fim e recupera as buscas que ficaram pendentes sem job na fila.
 */
class SearchRunner
{
    /** Texto do aviso quando os processos achados entram sozinhos (busca das boas-vindas e a releitura dela). */
    public const AUTO_IMPORT_NOTICE = 'Os processos elegíveis estão sendo adicionados ao escritório e monitorados até o limite do plano.';

    public function __construct(
        private AlertsService $alerts,
        private JobsService $jobs,
        private CourtDataProvider $court,
        private MonitorLocks $locks,
        private SearchAttempt $attempt,
        private AutoImport $autoImport,
    ) {}

    /** Mescla sob lock para preservar os IDs importados por outro worker e manter índices estáveis. */
    private function persistSearchResults(string $id, int $attempt, array $incoming, bool $finished = false, ?OabGaps $gaps = null): ?LawsuitMonitor
    {
        return Db::tx(function () use ($id, $attempt, $incoming, $finished, $gaps) {
            $tenantId = Ctx::tenantId();
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('searchAttempt', $attempt)->whereNull('pausedAt')->where('status', 'RUNNING')->first();
            if (! $row) {
                return null;
            }
            $results = CourtLink::monitorResults($row->result);
            $indexes = [];
            foreach ($results as $index => $item) {
                $indexes[$item['cnjNumber']] = $index;
            }
            foreach ($incoming as $item) {
                $index = $indexes[$item['cnjNumber']] ?? null;
                if ($index === null) {
                    $indexes[$item['cnjNumber']] = count($results);
                    $results[] = $item;
                } else {
                    $previous = $results[$index];
                    $merged = array_merge($previous, $item);
                    unset($merged['importedMatterId'], $merged['importError']);
                    foreach (['importedMatterId', 'importError'] as $kept) {
                        if (array_key_exists($kept, $previous)) {
                            $merged[$kept] = $previous[$kept];
                        }
                    }
                    $results[$index] = $merged;
                }
            }
            $remaining = false;
            $allImported = true;
            $anyImported = false;
            foreach ($results as $item) {
                $imported = Js::truthy($item['importedMatterId'] ?? null);
                $anyImported = $anyImported || $imported;
                // Processo parado há mais de dois anos (`stale`) não entra na importação automática.
                $allImported = $allImported && ($imported || Js::truthy($item['stale'] ?? null));
                $remaining = $remaining || AutoImport::awaitsImport($item);
            }
            $data = ['result' => $results];
            if ($finished) {
                $data += [
                    'status' => $results !== [] ? ($row->autoImport && $allImported && $anyImported ? 'LINKED' : 'FOUND') : 'NOT_FOUND',
                    'autoImportPending' => $row->autoImport && $remaining, 'lastSyncAt' => Carbon::now(), 'finishedAt' => Carbon::now(),
                    ...($gaps?->fields() ?? ['errorCode' => null, 'errorMessage' => null]),
                ];
            }
            $row->update($data);

            return $row;
        });
    }

    public function recoverSearches(): array
    {
        $rows = LawsuitMonitor::admin()->whereIn('status', SearchAttempt::PENDING)->whereNull('pausedAt')->where('updatedAt', '<', Carbon::now()->subMilliseconds(60000))
            ->orderBy('updatedAt')->limit(100)->get(['id', 'tenantId', 'searchAttempt', 'createdById']);
        foreach ($rows as $row) {
            Ctx::runAsTenant($row->tenantId, function () use ($row) {
                try {
                    $job = $this->jobs->status("monitor-search-{$row->id}-{$row->searchAttempt}");
                    if ($job && in_array($job['state'], ['failed', 'completed'], true)) {
                        LawsuitMonitor::query()->where('id', $row->id)->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->whereIn('status', SearchAttempt::PENDING)->update([
                            'status' => 'FAILED', 'creditsUsed' => 0, 'errorCode' => 'SEARCH_INTERRUPTED',
                            'errorMessage' => 'A consulta foi interrompida. Tente novamente para retomar o acompanhamento.', 'finishedAt' => Carbon::now(),
                        ]);
                    } else {
                        $this->attempt->enqueueSearch($row->id, $row->searchAttempt);
                    }
                } catch (Throwable) {
                    Log::warning("Recuperação da busca {$row->id} aguarda a fila.");
                }
            }, $row->createdById ? ['userId' => $row->createdById] : []);
        }

        return ['pending' => $rows->count()];
    }

    public function jobSearch(array $data, JobHandle $job): array
    {
        return $this->runSearch($data['id'], $data['attempt'] ?? 0, $job);
    }

    public function runSearch(string $id, int $attempt, ?JobHandle $job = null): array
    {
        if (! FeatureAccess::enabled('lawsuitSearch', Ctx::tenantId())) {
            return ['skipped' => true];
        }

        $active = static fn ($q) => $q->where('id', $id)->where('searchAttempt', $attempt)->whereNull('pausedAt');
        $row = LawsuitMonitor::query()->where($active)->whereIn('status', SearchAttempt::PENDING)->first();
        if (! $row) {
            return ['skipped' => true];
        }
        if (! LawsuitMonitor::query()->where($active)->whereIn('status', SearchAttempt::PENDING)->update(['status' => 'RUNNING', 'startedAt' => $row->startedAt ?? Carbon::now()])) {
            return ['skipped' => true];
        }
        $gaps = null;
        $stopped = static fn () => Errors::conflict('SEARCH_STOPPED', 'A execução desta busca foi pausada ou removida.');
        $options = [
            'selectedSource' => $row->mode === 'COURT_SELECTION',
            'modalityId' => $row->modalityId,
            'parameters' => Js::obj($row->parameters ?? []),
            'idempotencyKey' => "orvya:monitor:$id:$attempt",
            'resumeSearchId' => $row->providerSearchId,
            'assertActive' => $this->attempt->activeCheck($id, $attempt),
            'onResults' => function (array $items) use ($id, $attempt, $row, $stopped) {
                $eligible = $row->autoImport ? array_values(array_filter($items, static fn ($item) => CourtDataUtils::hasRegistrablePoles($item['parties'] ?? []))) : $items;
                $saved = $this->persistSearchResults($id, $attempt, $eligible);
                if (! $saved) {
                    throw $stopped();
                }
                if ($row->autoImport) {
                    $this->autoImport->enqueueAutoImports($saved, array_map(static fn ($item) => $item['cnjNumber'], $items));
                }
            },
            'onGaps' => static function (array $found) use (&$gaps) {
                $gaps = OabGaps::of($found);
            },
            'onAccepted' => function (string $searchId) use ($active, $stopped) {
                if (! LawsuitMonitor::query()->where($active)->where('status', 'RUNNING')->update(['providerSearchId' => $searchId])) {
                    throw $stopped();
                }
            },
        ];
        try {
            $court = Js::truthy($row->courtId) ? Court::admin()->find($row->courtId) : null;
            if (Js::truthy($row->cnjNumber)) {
                $found = $this->court->searchByCnj($row->cnjNumber, $court?->code, $options);
                if ($found && preg_match('/^\d{20}$/D', $row->cnjNumber) && Validators::onlyDigits($found['cnjNumber']) !== $row->cnjNumber) {
                    throw Errors::upstream('A fonte devolveu outro processo. A consulta será retomada.');
                }
                $result = $found ? [$found] : [];
            } else {
                $result = $this->court->searchByOab($row->oabNumber, $row->oabUf, $court?->code, null, $options);
            }
        } catch (Throwable $error) {
            if (! $this->attempt->searchIsActive($id, $attempt)) {
                return ['skipped' => true];
            }
            $appError = $error instanceof AppError ? $error : null;
            $terminal = ! empty($appError?->details['terminal']);
            $transient = ! $appError || (! $terminal && in_array($appError->errorCode, ['UPSTREAM_ERROR', 'RATE_LIMITED'], true));
            if ($transient && ($job?->attemptsMade ?? 0) + 1 < ($job?->maxAttempts ?? 1)) {
                throw $error;
            }
            $failure = $appError ?? Errors::upstream('Não foi possível concluir a busca. Tente novamente.');
            $code = is_string($failure->details['code'] ?? null) ? $failure->details['code'] : $failure->errorCode;
            $failed = LawsuitMonitor::query()->where($active)->where('status', 'RUNNING')->update([
                'status' => 'FAILED', 'creditsUsed' => 0, 'errorCode' => $terminal ? "TERMINAL_$code" : $code, 'errorMessage' => $failure->getMessage(), 'finishedAt' => Carbon::now(),
            ]);
            if ($row->autoImport) {
                $this->autoImport->settleAutoImport($id);
            }
            if ($failed) {
                $this->notifyFinished($row, 'Busca de processos não concluída', $failure->getMessage());
            }

            return $failed ? ['status' => 'FAILED'] : ['skipped' => true];
        }
        $eligible = $row->autoImport ? array_values(array_filter($result, static fn ($item) => CourtDataUtils::hasRegistrablePoles($item['parties'] ?? []))) : $result;
        $saved = $this->persistSearchResults($id, $attempt, $eligible, true, $gaps);
        if ($saved?->autoImport) {
            $this->autoImport->enqueueAutoImports($saved);
        }
        if ($saved) {
            $count = count(CourtLink::monitorResults($saved->result));
            $body = match (true) {
                $count === 0 => 'Nenhum processo encontrado.',
                (bool) $saved->autoImport => self::AUTO_IMPORT_NOTICE,
                default => $count === 1 ? '1 processo encontrado.' : "$count processos encontrados.",
            };
            $this->notifyFinished($row, $gaps?->incomplete ? 'Busca de processos concluída em parte' : 'Busca de processos concluída', trim("$body {$saved->errorMessage}"));

            return ['status' => $saved->status, 'count' => $count];
        }

        return ['skipped' => true];
    }

    private function notifyFinished(LawsuitMonitor $row, string $title, string $body): void
    {
        if (! Js::truthy($row->createdById)) {
            return;
        }
        try {
            $this->alerts->notify($row->createdById, ['tenantId' => $row->tenantId, 'category' => 'LAWSUIT', 'title' => $title, 'body' => $body, 'link' => Schemas::lawsuitSearchResultsPath($row->id, $row->mode)]);
        } catch (Throwable) {
            Log::warning("Não foi possível notificar a conclusão da busca {$row->id}.");
        }
    }
}
