<?php

namespace App\Modules\Monitors\Monitoring;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\FieldHistory;
use App\Core\Shared\CourtNames;
use App\Core\Support\Js;
use App\Models\Court;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\ProcessMonitoring;
use App\Models\Tenant;
use App\Modules\Alerts\AlertsService;
use App\Modules\Contacts\PartyDocuments;
use App\Modules\Matters\AutomaticMovements;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtLink;
use App\Modules\Monitors\MonitoringSchedule;
use App\Modules\Monitors\MonitorLocks;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * Coleta de andamentos de um vínculo de monitoramento (job `monitors.collect`): consulta a fonte por rota (instância e
 * grau), grava andamentos, alertas e watermark no mesmo commit, e desliga o monitoramento de processo em segredo de
 * justiça. A fila limita a concorrência; o banco revalida escritório, prazo e geração no consumo.
 */
class MonitoringCollector
{
    /**
     * Respostas do JUS.BR sobre o próprio processo: não encontrado, ou recusado só para ele com a conta confirmada (é como
     * o portal responde ao processo que não tem). Queda, pausa e fila da fonte ficam fora.
     */
    private const PROCESS_NOT_SHOWN = ['NOT_FOUND', 'REFUSED'];

    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private AlertsService $alerts,
        private CourtDataProvider $court,
        private MovementAlerts $movements,
        private MonitorLocks $locks,
    ) {}

    public function jobCollect(array $data): array
    {
        return $this->collectMonitoring($data['id']);
    }

    private static function usableOffice(?Tenant $tenant): bool
    {
        return $tenant !== null && ! ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt(Carbon::now()));
    }

    /** A fila limita a concorrência; o banco revalida escritório, prazo e geração no consumo. */
    private function collectMonitoring(string $id): array
    {
        $tenantId = Ctx::tenantId();
        $tenant = Tenant::admin()->where('id', $tenantId)->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->first(['id', 'status', 'trialEndsAt']);
        if (! self::usableOffice($tenant) || ! FeatureAccess::enabled('lawsuitSearch', $tenantId)) {
            return ['skipped' => true];
        }
        $row = ProcessMonitoring::query()->where('id', $id)->where('requested', true)->where('suspended', false)->where('nextAttemptAt', '<=', Carbon::now())->first();
        if (! $row) {
            return ['skipped' => true];
        }
        $startedAt = Carbon::now();
        $afterCommit = [];
        $movementsAdded = 0;
        $outcome = 'SKIPPED';
        $claimed = ProcessMonitoring::admin()->where('id', $row->id)->where('tenantId', $tenantId)->where('generation', $row->generation)->where('requested', true)->where('suspended', false)->where('nextAttemptAt', $row->nextAttemptAt)
            ->update(['generation' => Database::raw('"generation" + 1'), 'lastAttemptAt' => $startedAt, 'nextAttemptAt' => Carbon::now()->addMilliseconds(15 * 60000)]);
        if (! $claimed) {
            return ['skipped' => true];
        }
        // Fence: uma tarefa retomada pela fila nunca finaliza por cima de outra coleta.
        $generation = $row->generation + 1;
        try {
            $links = MonitoringTarget::query()->where('monitoringId', $row->id)->get();
            $matters = Matter::query()->whereIn('id', $links->pluck('matterId')->all())->whereNull('deletedAt')->where('status', 'ACTIVE')->get(['id', 'instance', 'courtId'])->keyBy('id');
            $instances = MatterInstance::query()->whereIn('id', $links->pluck('instanceId')->filter()->values()->all())->get(['id', 'instance', 'courtId'])->keyBy('id');
            $courtIds = $matters->concat($instances->values())->pluck('courtId')->filter()->values()->all();
            $byCourt = Court::admin()->whereIn('id', $courtIds)->pluck('code', 'id');
            $routes = [];
            foreach ($links as $link) {
                if (! isset($matters[$link->matterId])) {
                    continue;
                }
                $record = $link->instanceId ? ($instances[$link->instanceId] ?? null) : $matters[$link->matterId];
                if (! $record) {
                    continue;
                }
                $grade = $record->instance === 'SECOND' ? 'G2' : (in_array($record->instance ?? '', ['SUPERIOR', 'SUPREME'], true) ? 'SUP' : null);
                $courtCode = $link->instanceId || $grade ? ($record->courtId ? ($byCourt[$record->courtId] ?? null) : null) : null;
                $key = ($courtCode ?? '').':'.($grade ?? 'AUTO');
                $routes[$key] ??= (object) ['courtCode' => $courtCode, 'grade' => $grade, 'targets' => [], 'moves' => [], 'snapshot' => null, 'snapshotCourtId' => null, 'parties' => [], 'claimValue' => null, 'missing' => null, 'fromOrigin' => false];
                $routes[$key]->targets[] = $link;
            }
            if ($routes === []) {
                throw new \RuntimeException('Monitoramento sem destino elegível.');
            }
            $byTarget = [];
            foreach ($routes as $route) {
                $initial = ! $row->initialized || (bool) array_filter($route->targets, static fn ($target) => ! $target->initialized);
                // A mesma identidade nas rotas da coleta: o teto diário do processo conta uma coleta, não uma leitura por grau.
                $options = ['automatic' => true, 'idempotencyKey' => "orvya:collect:{$row->id}:$generation"];
                if ($route->grade !== null) {
                    $options['grade'] = $route->grade;
                }
                // A capa do processo (`snapshot`) só completa o cadastro na primeira coleta; as partes, com o CPF/CNPJ
                // que o tribunal mostrar, e o valor da causa vêm em toda coleta para completar o processo.
                $options['onSnapshot'] = static function (array $value) use ($route, $initial) {
                    $route->parties = is_array($value['parties'] ?? null) ? $value['parties'] : [];
                    $route->claimValue = is_numeric($value['claimValue'] ?? null) && (float) $value['claimValue'] > 0 ? number_format((float) $value['claimValue'], 2, '.', '') : null;
                    if ($initial) {
                        $route->snapshot = $value;
                    }
                };
                try {
                    $route->moves = $this->court->fetchMovements($row->cnjNumber, $route->courtCode, $initial ? null : $row->lastCompleteAt, $options);
                } catch (Throwable $error) {
                    if ($absent = self::splitAbsentInstances($route, $error)) {
                        $routes[] = $absent;
                        foreach ($absent->targets as $target) {
                            $byTarget[$target->id] = $absent;
                        }
                    }
                    // Processo cadastrado no 2º grau cujo recurso não aparece mais (os autos voltaram à origem), ou em
                    // tribunal superior que não o mostra: vale a origem, que no superior é o tribunal do número. Só no
                    // vínculo do próprio processo; a instância cadastrada não recebe outro grau.
                    if (self::readsOriginInstead($route, $error)) {
                        unset($options['grade']);
                        $route->fromOrigin = true;
                        try {
                            $route->moves = $this->court->fetchMovements($row->cnjNumber, $route->grade === 'SUP' ? null : $route->courtCode, $initial ? null : $row->lastCompleteAt, $options);
                        } catch (Throwable $fallback) {
                            throw MonitoringSchedule::isMonitoringDeferral($fallback) ? $fallback : $error;
                        }
                    } elseif (self::instanceNotFound($route, $error)) {
                        $route->missing = $error;
                    } else {
                        throw $error;
                    }
                }
                if ($route->snapshot) {
                    $route->snapshotCourtId = CourtLink::resolveResultCourt($route->snapshot['courtCode'] ?? null, null)?->id;
                }
                foreach ($route->targets as $target) {
                    $byTarget[$target->id] = $route;
                }
            }
            // Só instâncias que o tribunal não mostra: nada foi lido, então é falha e não coleta concluída.
            $missing = array_column($routes, 'missing');
            if (! in_array(null, $missing, true)) {
                throw reset($missing);
            }
            // OutboundMessage é restrito ao papel administrativo: alerta, e-mail e watermark no mesmo commit.
            $movementsAdded = Db::adminTx(function () use ($row, $tenantId, $generation, $routes, $byTarget, $startedAt, &$afterCommit, &$outcome) {
                $this->locks->advisoryLock($tenantId.':monitoring-quota', 'admin');
                $documented = [];
                // A lista diária não usa o lock de cota; o lock da linha impede perder sinais recebidos entre a leitura e o watermark.
                $this->locks->lockRow('ProcessMonitoring', $row->id, $tenantId, 'admin');
                $current = ProcessMonitoring::admin()->where('id', $row->id)->where('tenantId', $tenantId)->where('requested', true)->where('suspended', false)->where('generation', $generation)->first();
                $office = Tenant::admin()->where('id', $tenantId)->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->first();
                if (! $current || ! self::usableOffice($office)) {
                    return 0;
                }
                $targets = MonitoringTarget::admin()->where('tenantId', $tenantId)->where('monitoringId', $row->id)->orderBy('matterId')->get()
                    // O andamento da origem fica na instância que o tribunal mostrou, quando ela também é monitorada.
                    ->sortBy(static fn ($target) => (int) ($byTarget[$target->id]->fromOrigin ?? false));
                $notices = [];
                $isProvisional = static fn (array $moves) => (bool) array_filter($moves, static fn ($m) => Js::truthy($m['provisional'] ?? null));
                $provisional = false;
                foreach ($routes as $route) {
                    $provisional = $provisional || $isProvisional($route->moves);
                }
                $added = 0;
                foreach ($targets as $target) {
                    $route = $byTarget[$target->id] ?? null;
                    if (! $route) {
                        continue;
                    }
                    if ($target->instanceId) {
                        MatterInstance::admin()->where('id', $target->instanceId)->where('tenantId', $tenantId)->whereIn('status', ['ACTIVE', 'NOT_FOUND'])->update(['status' => $route->missing ? 'NOT_FOUND' : 'ACTIVE']);
                    }
                    // Instância cadastrada que as consultas não mostram: segue como não lida, sem travar as demais.
                    if ($route->missing) {
                        MonitoringTarget::admin()->where('id', $target->id)->where('tenantId', $tenantId)->update(['initialized' => false]);

                        continue;
                    }
                    $targetProvisional = $isProvisional($route->moves);
                    $matter = Matter::admin()->where('id', $target->matterId)->where('tenantId', $tenantId)->whereNull('deletedAt')->where('status', 'ACTIVE')->first();
                    if (! $matter) {
                        continue;
                    }
                    // Partes do tribunal no processo (CPF/CNPJ nos contatos e as que faltam, pelo vínculo do próprio processo;
                    // no do recurso, só o documento), uma vez por processo; num ponto de salvamento, para uma falha aqui
                    // não desfazer os andamentos.
                    if ($route->parties !== [] && ($route->fromOrigin || ! isset($documented[$matter->id]))) {
                        $documented[$matter->id] = true;
                        try {
                            Db::admin()->transaction(fn () => $target->instanceId
                                ? PartyDocuments::fillMatterParties($tenantId, $matter->id, $route->parties)
                                : PartyDocuments::syncMatterParties($tenantId, $matter->id, $route->parties, $matter->createdById ?? $matter->responsibleId));
                        } catch (Throwable $error) {
                            Log::warning('Monitoramento: partes do tribunal não gravadas.', ['matterId' => $matter->id, 'error' => $error->getMessage()]);
                        }
                    }
                    // Só o que é anterior ao último andamento conhecido é carga histórica.
                    $knownQuery = Movement::admin()->where('tenantId', $tenantId)->where('matterId', $matter->id)->where('source', 'AUTOMATIC');
                    $target->instanceId ? $knownQuery->where('instanceId', $target->instanceId) : $knownQuery->whereNull('instanceId');
                    // Processo que só tinha leituras vazias do grau cadastrado: o histórico da origem é carga inicial, não novidade.
                    if ($route->fromOrigin && ! $knownQuery->exists()) {
                        $target->initialized = false;
                    }
                    // Os provisórios (importação que não leu o histórico inteiro) não dizem até onde ele foi lido: com eles, só
                    // é novidade o que saiu depois de o processo entrar no monitoramento.
                    $knownAt = $target->initialized ? null : ((clone $knownQuery)->whereRaw("coalesce(\"provenance\"->>'provisional', 'false') <> 'true'")->max('occurredAt')
                        ?? ($knownQuery->exists() ? $row->enabledAt : null));
                    $firstAt = $target->initialized ? $knownQuery->min('occurredAt') : null;
                    $known = $knownAt ? Carbon::parse($knownAt, 'UTC') : null;
                    $fresh = AutomaticMovements::persistCourtMovements($tenantId, $matter->id, $route->moves, $target->instanceId, 'admin');
                    $added += count($fresh);
                    if (! $targetProvisional) {
                        MonitoringTarget::admin()->where('id', $target->id)->where('tenantId', $tenantId)->update(['initialized' => true]);
                    }
                    if (! $target->instanceId) {
                        $snapshot = $route->snapshot;
                        $update = ['monitorStatus' => $targetProvisional ? 'PENDING' : 'LINKED'];
                        if (! $matter->courtId && $route->snapshotCourtId) {
                            $update['courtId'] = $route->snapshotCourtId;
                        }
                        foreach (['actionType', 'subject'] as $field) {
                            if (! Js::truthy($matter->{$field}) && Js::truthy($snapshot[$field] ?? null)) {
                                $update[$field] = $snapshot[$field];
                            }
                        }
                        // Processo sem juízo recebe o da coleta no formato do app, num campo só.
                        if (! Js::truthy($matter->courtDivision) && ! Js::truthy($matter->courtBranch) && ! Js::truthy($matter->courtForum)) {
                            $court = CourtNames::normalizeMatter([$snapshot['courtBranch'] ?? null, $snapshot['courtForum'] ?? null], [
                                'actionType' => Js::truthy($matter->actionType) ? $matter->actionType : ($snapshot['actionType'] ?? null),
                                'cnjNumber' => $matter->cnjNumber,
                                'courtCode' => $snapshot['courtCode'] ?? null,
                                'instance' => $matter->instance,
                            ]);
                            if ($court !== null) {
                                $update['courtDivision'] = $court;
                            }
                        }
                        // Valor da causa do tribunal em processo sem valor (vazio ou zero), em toda coleta.
                        if ($route->claimValue !== null && (float) (string) ($matter->claimValue ?? 0) <= 0) {
                            $update['claimValue'] = $route->claimValue;
                        }
                        if (! $matter->distributedAt && Js::truthy($snapshot['distributedAt'] ?? null)) {
                            $update['distributedAt'] = Carbon::parse($snapshot['distributedAt'].'T00:00:00Z')->utc();
                        }
                        Matter::admin()->where('id', $matter->id)->where('tenantId', $tenantId)->update($update);
                        // Dados vindos do tribunal entram no histórico da ficha com a origem "monitoramento".
                        [$old, $new] = FieldHistory::changes('Matter', FieldHistory::snapshot('Matter', $matter), $update);
                        if ($new !== []) {
                            $this->audit->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $matter->id, 'tenantId' => $tenantId, 'before' => $old, 'after' => $new, 'source' => 'MONITOR']);
                        }
                    }
                    $news = $target->initialized ? MovementAlerts::freshSinceFirst($fresh, $firstAt) : ($known ? MovementAlerts::freshSinceKnown($fresh, $known) : []);
                    if ($news !== []) {
                        $notices[$matter->id] ??= ['matter' => $matter, 'fresh' => []];
                        array_push($notices[$matter->id]['fresh'], ...$news);
                    }
                }
                // Alerta, e-mail e watermark no mesmo commit. A carga histórica não gera avisos.
                foreach ($notices as $notice) {
                    $fresh = $notice['fresh'];
                    usort($fresh, static fn ($a, $b) => Carbon::parse($b['occurredAt'])->getTimestampMs() <=> Carbon::parse($a['occurredAt'])->getTimestampMs());
                    $this->movements->notifyMovementsInTransaction($tenantId, ['matter' => $notice['matter'], 'count' => count($fresh), 'body' => MovementAlerts::movementNoticeBody($fresh), 'movementIds' => array_column($fresh, 'id')], $afterCommit);
                }
                $pendingSignal = $current->signalAt && $current->signalAt->gt($startedAt) ? $current->signalAt : null;
                $sources = [];
                foreach ($routes as $route) {
                    $last = $route->moves !== [] ? $route->moves[count($route->moves) - 1] : null;
                    $source = $route->snapshot['provenance']['source'] ?? ($last['source'] ?? null);
                    if ($source !== null) {
                        $sources[$source] = true;
                    }
                }
                $sourceList = implode(',', array_keys($sources));
                ProcessMonitoring::admin()->where('id', $row->id)->where('tenantId', $tenantId)->update([
                    'initialized' => $current->initialized || ! $provisional,
                    'lastCompleteAt' => $provisional ? $row->lastCompleteAt : $startedAt,
                    'lastError' => null,
                    'lastSource' => $sourceList !== '' ? $sourceList : $current->lastSource,
                    'signalAt' => $pendingSignal,
                    'nextAttemptAt' => $pendingSignal ?? Carbon::now()->addMilliseconds($provisional ? 30 * 60000 : 6 * 3600000),
                ]);
                $outcome = $provisional ? 'PROVISIONAL' : 'COMPLETED';

                return $added;
            });
            // Falhas de fila/SSE não desfazem andamentos nem alertas persistidos; mail.sweep recupera a outbox.
            foreach ($afterCommit as $publish) {
                try {
                    $publish();
                } catch (Throwable) {
                    // indicação em tempo real é opcional
                }
            }
        } catch (Throwable $error) {
            // Segredo de justiça: nenhuma consulta pública mostra o processo. Desliga a busca automática em
            // vez de repetir para sempre (gastava a cota do JUS.BR e atrasava a carteira inteira).
            if ($error instanceof AppError && $error->errorCode === 'SEARCH_SEALED') {
                $this->disableMonitoring($row->id, $tenantId, sealed: true);

                return ['monitors' => 1, 'movementsAdded' => 0, 'outcome' => 'SEALED_DISABLED'];
            }
            // Execução da pena: tramita no SEEU, sem consulta pública nem conector. Nunca concluída e só com
            // processos dessa classe, a busca automática é desligada com aviso em vez de falhar todo dia. Só quando
            // as consultas responderam que não acham o processo: queda ou demora da fonte é tentada de novo.
            if (! $row->lastCompleteAt && $error instanceof AppError && in_array($error->details['code'] ?? null, self::PROCESS_NOT_SHOWN, true) && $this->onlyPenalExecution($row->id, $tenantId)) {
                $this->disableMonitoring($row->id, $tenantId, sealed: false);

                return ['monitors' => 1, 'movementsAdded' => 0, 'outcome' => 'PENAL_EXECUTION_DISABLED'];
            }
            $sourceCode = $error instanceof AppError && is_string($error->details['code'] ?? null) ? '/'.$error->details['code'] : '';
            $retryAt = MonitoringSchedule::monitoringRetryAt($error);
            $deferred = MonitoringSchedule::isMonitoringDeferral($error);
            if (! $deferred) {
                $retryAt = MonitoringSchedule::failureStreakRetryAt($retryAt, $row->lastError, $row->lastCompleteAt, $row->enabledAt);
            }
            Log::warning("Coleta {$row->id} do escritório $tenantId ".($deferred ? 'adiada' : 'falhou').' ('.($error instanceof AppError ? $error->errorCode : 'INTERNAL')."$sourceCode); nova tentativa em ".$retryAt->toISOString().'.');
            Db::tx(function () use ($row, $tenantId, $generation, $error, $retryAt, $startedAt, $deferred) {
                $this->locks->advisoryLock($tenantId.':monitoring-quota');
                $changed = ProcessMonitoring::query()->where('id', $row->id)->where('tenantId', $tenantId)->where('requested', true)->where('suspended', false)->where('generation', $generation)
                    ->update(['lastError' => $error instanceof AppError ? $error->getMessage() : 'A fonte não concluiu a coleta.', 'nextAttemptAt' => $retryAt]);
                if ($changed) {
                    ProcessMonitoring::query()->where('id', $row->id)->where('tenantId', $tenantId)->where('generation', $generation)->where('signalAt', '<=', $startedAt)->update(['signalAt' => null]);
                    $target = 'FROM "MonitoringTarget" t WHERE t."monitoringId"=? AND t."tenantId"=? AND t."instanceId" IS NULL AND m.id=t."matterId" AND m."tenantId"=t."tenantId" AND m."deletedAt" IS NULL';
                    if (! $deferred) {
                        Db::app()->update('UPDATE "Matter" m SET "monitorStatus"=\'FAILED\' '.$target, [$row->id, $tenantId]);
                    } elseif (! Js::truthy($row->lastError) || MonitoringSchedule::isDeferralMessage($row->lastError)) {
                        // Um adiamento depois de outro adiamento (ou de um sucesso) desfaz o "FAILED" gravado pela versão anterior.
                        Db::app()->update('UPDATE "Matter" m SET "monitorStatus"=CASE WHEN t.initialized THEN \'LINKED\' ELSE \'PENDING\' END '.$target.' AND m."monitorStatus"=\'FAILED\'', [$row->id, $tenantId]);
                    }
                }
            });

            return ['monitors' => 1, 'movementsAdded' => 0, 'outcome' => $deferred ? 'DEFERRED' : 'FAILED', 'retryAt' => $retryAt->format('Y-m-d\TH:i:s.v\Z')];
        }

        return ['monitors' => 1, 'movementsAdded' => $movementsAdded, 'outcome' => $outcome];
    }

    /** As consultas responderam que não mostram o processo, ou que não o mostram neste grau. */
    private static function notShown(Throwable $error): bool
    {
        return $error instanceof AppError && in_array($error->details['code'] ?? null, ['GRADE_NOT_FOUND', ...self::PROCESS_NOT_SHOWN], true);
    }

    /**
     * A coleta tenta a origem antes de registrar a falha do vínculo do processo (sem instância cadastrada): no 2º grau, em
     * qualquer falha que não seja adiamento nem segredo de justiça; no tribunal superior, só quando as consultas não o mostram.
     */
    private static function readsOriginInstead(object $route, Throwable $error): bool
    {
        if (array_filter($route->targets, static fn ($target) => (bool) $target->instanceId)) {
            return false;
        }
        if ($route->grade === 'SUP') {
            return self::notShown($error);
        }

        return $route->grade === 'G2' && ! MonitoringSchedule::isMonitoringDeferral($error)
            && ! ($error instanceof AppError && $error->errorCode === 'SEARCH_SEALED');
    }

    /** Processo e instância cadastrados no mesmo grau ausente: a instância sai da rota, como não encontrada, e o processo segue. */
    private static function splitAbsentInstances(object $route, Throwable $error): ?object
    {
        [$instances, $own] = collect($route->targets)->partition(static fn ($target) => (bool) $target->instanceId);
        if (! self::notShown($error) || $instances->isEmpty() || $own->isEmpty()) {
            return null;
        }
        $absent = clone $route;
        $absent->targets = $instances->all();
        $absent->missing = $error;
        $route->targets = $own->all();

        return $absent;
    }

    /** O grau de uma instância cadastrada (recurso, por exemplo) não aparece nas consultas públicas do processo. */
    private static function instanceNotFound(object $route, Throwable $error): bool
    {
        return self::notShown($error) && ! array_filter($route->targets, static fn ($target) => ! $target->instanceId);
    }

    /** Todos os processos ativos ligados à coleta são de execução da pena (SEEU). */
    private function onlyPenalExecution(string $monitoringId, string $tenantId): bool
    {
        $matterIds = MonitoringTarget::query()->where('tenantId', $tenantId)->where('monitoringId', $monitoringId)->pluck('matterId')->unique()->all();
        $classes = Matter::query()->where('tenantId', $tenantId)->whereIn('id', $matterIds)->whereNull('deletedAt')->pluck('actionType')->all();
        if ($classes === []) {
            return false;
        }
        foreach ($classes as $class) {
            if (! is_string($class) || ! str_starts_with(Str::lower(Str::ascii(trim($class))), 'execucao da pena')) {
                return false;
            }
        }

        return true;
    }

    /**
     * Desliga o monitoramento dos processos (e instâncias) ligados a esta coleta, como o "desvincular" do
     * processo, e avisa o responsável. Segredo de justiça (`sealed`) também marca o processo; a execução
     * da pena (SEEU) só desliga. Quem tiver acesso religa no processo.
     */
    private function disableMonitoring(string $monitoringId, string $tenantId, bool $sealed): void
    {
        $matters = [];
        Db::tx(function () use ($monitoringId, $tenantId, $sealed, &$matters) {
            $targets = MonitoringTarget::query()->where('tenantId', $tenantId)->where('monitoringId', $monitoringId)->get(['matterId', 'instanceId']);
            foreach ($targets as $target) {
                $this->limits->deactivateMonitoring($target->matterId, $target->instanceId);
                if ($target->instanceId) {
                    MatterInstance::query()->where('tenantId', $tenantId)->where('id', $target->instanceId)->update(['isMonitored' => false]);

                    continue;
                }
                Matter::query()->where('id', $target->matterId)->where('tenantId', $tenantId)
                    ->update(['isMonitored' => false, 'monitorStatus' => null, ...($sealed ? ['judicialSecrecy' => true] : []), 'version' => Database::raw('"version" + 1')]);
                $matters[$target->matterId] = true;
            }
            $this->limits->reconcileMonitoring($tenantId);
            $this->audit->log(['action' => $sealed ? 'monitoring.sealed_disabled' : 'monitoring.penal_execution_disabled', 'entity' => 'ProcessMonitoring', 'entityId' => $monitoringId, 'after' => ['matterIds' => array_keys($matters)]], 'pgsql');
        });
        Log::info("Coleta $monitoringId do escritório $tenantId desligada: ".($sealed ? 'processo em segredo de justiça.' : 'execução da pena (SEEU).'));
        foreach (array_keys($matters) as $matterId) {
            $matter = Matter::query()->where('id', $matterId)->where('tenantId', $tenantId)->first(['id', 'title', 'cnjNumber', 'responsibleId', 'createdById']);
            $userId = $matter?->responsibleId ?: $matter?->createdById;
            if (! $matter || ! $userId) {
                continue;
            }
            try {
                $this->alerts->notify($userId, [
                    'tenantId' => $tenantId,
                    'category' => 'LAWSUIT',
                    'title' => $sealed ? 'Monitoramento desligado: processo em segredo de justiça' : 'Monitoramento desligado: execução da pena no SEEU',
                    'body' => trim(($matter->title ?: '').' '.($matter->cnjNumber ? "({$matter->cnjNumber})" : '')).'. '.($sealed
                        ? 'As consultas públicas não mostram processos em segredo de justiça, então a busca automática foi desligada.'
                        : 'A execução da pena tramita no SEEU, que não tem consulta automática, então a busca automática foi desligada.'),
                    'link' => "/app/matters/{$matter->id}",
                ]);
            } catch (Throwable) {
                // o aviso é opcional; o desligamento já foi gravado
            }
        }
    }
}
