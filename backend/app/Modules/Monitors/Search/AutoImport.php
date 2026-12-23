<?php

namespace App\Modules\Monitors\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\LawsuitMonitor;
use App\Models\Membership;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Marketing\MarketingEvents;
use App\Modules\Matters\CourtLink;
use App\Modules\Matters\MattersService;
use App\Modules\Monitors\MonitorLocks;
use App\Modules\Monitors\SearchAttempt;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Importação automática da busca de boas-vindas por OAB: inicia a busca, enfileira uma importação por resultado
 * elegível, registra o erro de quem não entrou e encerra a pendência quando não há mais nada a cadastrar.
 */
class AutoImport
{
    public function __construct(
        private AuditService $audit,
        private JobsService $jobs,
        private MattersService $matters,
        private MonitorLocks $locks,
        private SearchAttempt $attempt,
        private ResultImports $imports,
    ) {}

    public function startWelcomeOab(array $input): array
    {
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $row = Db::adminTx(function () use ($input, $tenantId, $userId) {
            Db::admin()->select('SELECT id FROM "User" WHERE id = ? FOR UPDATE', [$userId]);
            $user = User::admin()->findOrFail($userId);
            if (! $user->welcomeOabPending) {
                $previous = LawsuitMonitor::admin()->where('tenantId', $tenantId)->where('createdById', $userId)->where('autoImport', true)->orderByDesc('createdAt')->first();
                if ($previous) {
                    return $previous;
                }
                throw Errors::conflict('WELCOME_COMPLETED', 'A etapa de boas-vindas já foi concluída. Faça outra busca em Buscar processos.');
            }
            $row = LawsuitMonitor::admin()->create([
                'tenantId' => $tenantId, 'createdById' => $userId, 'mode' => 'OAB_BATCH', 'modalityId' => 'djen.oab',
                'parameters' => ['numero' => $input['oabNumber'], 'uf' => $input['oabUf']],
                'oabNumber' => $input['oabNumber'], 'oabUf' => $input['oabUf'], 'status' => 'QUEUED', 'result' => [],
                'autoImport' => true, 'autoImportPending' => true,
            ]);
            User::admin()->where('id', $userId)->update(['welcomeOabPending' => false]);
            $this->audit->log(['action' => 'lawsuitMonitor.welcome', 'entity' => 'LawsuitMonitor', 'entityId' => $row->id, 'after' => $input]);

            return $row;
        });
        $this->attempt->enqueueSearch($row->id, $row->searchAttempt);

        return ['id' => $row->id];
    }

    /** A pessoa não tem OAB (ou não quer informar agora nem depois): o lembrete das boas-vindas não volta. */
    public function declineWelcomeOab(): void
    {
        $userId = Ctx::userId();
        if (User::admin()->where('id', $userId)->where('welcomeOabPending', true)->update(['welcomeOabPending' => false]) > 0) {
            $this->audit->log(['action' => 'user.welcomeOab.decline', 'entity' => 'User', 'entityId' => $userId]);
        }
    }

    /** @param list<string>|null $candidates */
    private function enqueueAutoImports(LawsuitMonitor $row, ?array $candidates = null): void
    {
        if (! LawsuitMonitor::query()->where('id', $row->id)->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->exists()) {
            return;
        }
        foreach (CourtLink::monitorResults($row->result) as $index => $item) {
            if (! self::awaitsImport($item) || ($candidates !== null && ! in_array($item['cnjNumber'], $candidates, true))) {
                continue;
            }
            try {
                $jobId = "monitor-auto-{$row->id}-{$row->searchAttempt}-$index";
                $existing = $this->jobs->find($jobId);
                if ($existing && in_array($existing['state'] ?? null, ['failed', 'completed'], true)) {
                    $this->jobs->forget($jobId);
                }
                $this->jobs->enqueue('monitors.auto-import', ['id' => $row->id, 'index' => $index, 'attempt' => $row->searchAttempt], [
                    'jobId' => $jobId, 'attempts' => 5, 'backoff' => ['type' => 'exponential', 'delay' => 10000],
                ]);
            } catch (Throwable) {
                Log::warning("Importação da busca {$row->id} aguarda recuperação da fila.");
            }
        }
    }

    public function recoverAutoImports(): mixed
    {
        // Escritório suspenso ou com teste vencido fica fora, com a pendência guardada para a reativação.
        $pending = static fn ($q) => $q->where('autoImport', true)->where('autoImportPending', true)->whereNull('pausedAt');
        $offices = LawsuitMonitor::admin()->where($pending)->distinct()->pluck('tenantId')->all();
        if ($offices === []) {
            return null;
        }
        $now = Carbon::now();
        $usable = Tenant::admin()->whereIn('id', $offices)->whereNull('deletedAt')->where(static function ($w) use ($now) {
            $w->where('status', 'ACTIVE')->orWhere(static fn ($t) => $t->where('status', 'TRIAL')->where(static fn ($e) => $e->whereNull('trialEndsAt')->orWhere('trialEndsAt', '>', $now)));
        })->pluck('id')->all();
        // Sem a função no plano, o job só seria pulado e recriado a cada minuto: a pendência espera a função voltar.
        $usable = array_values(array_filter($usable, static fn (string $id) => FeatureAccess::enabled('lawsuitSearch', $id)));
        $rows = LawsuitMonitor::admin()->where($pending)->whereIn('tenantId', $usable)->orderBy('updatedAt')->limit(100)->get();
        foreach ($rows as $row) {
            try {
                // Sem quem criou, `runAsJobUser` recusaria o job: o cron o recriaria a cada minuto.
                if (! self::activeMember($row->tenantId, $row->createdById)) {
                    $this->closeAutoImport($row->id, $row->tenantId);

                    continue;
                }
                $this->enqueueAsCreator($row);
                Ctx::runAsTenant($row->tenantId, fn () => $this->settleAutoImport($row->id), ['userId' => $row->createdById]);
            } catch (Throwable $e) {
                Log::error("monitors.auto-import.recover {$row->id}: ".$e->getMessage());
            }
        }

        return null;
    }

    /**
     * Os processos entram em nome de quem criou a busca, mesmo quando outra pessoa a repete ou retoma.
     *
     * @param  list<string>|null  $candidates
     */
    public function enqueueAsCreator(LawsuitMonitor $row, ?array $candidates = null): void
    {
        Ctx::runAsTenant($row->tenantId, fn () => $this->enqueueAutoImports($row, $candidates), ['userId' => $row->createdById]);
    }

    private static function activeMember(string $tenantId, ?string $userId): bool
    {
        return Js::truthy($userId) && Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($u) => $u->where('isActive', true))->exists();
    }

    private function closeAutoImport(string $id, string $tenantId): void
    {
        Ctx::runAsTenant($tenantId, fn () => Db::tx(function () use ($id, $tenantId) {
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->where('autoImportPending', true)->whereNull('pausedAt')->first();
            if (! $row) {
                return;
            }
            $results = CourtLink::monitorResults($row->result);
            foreach ($results as &$item) {
                if (self::awaitsImport($item)) {
                    $item['importError'] = 'Quem criou esta busca não tem mais acesso ao escritório.';
                }
            }
            unset($item);
            $row->update(['result' => $results, 'autoImportPending' => false]);
        }));
    }

    public function retryAutoImports(string $id): array
    {
        $row = Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $current = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->first();
            if (! $current) {
                throw Errors::notFound('Busca não encontrada.');
            }
            if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $current->createdById ?? ''])) {
                throw Errors::forbidden();
            }
            if ($current->pausedAt) {
                throw Errors::conflict('SEARCH_PAUSED', 'Retome a busca antes de adicionar os processos pendentes.');
            }
            $results = CourtLink::monitorResults($current->result);
            $missing = false;
            foreach ($results as &$item) {
                if (! Js::truthy($item['importedMatterId'] ?? null)) {
                    unset($item['importError']);
                    $missing = $missing || ! Js::truthy($item['stale'] ?? null);
                }
            }
            unset($item);
            // Quem criou saiu do escritório: a busca passa a quem repetiu, ou o cron encerraria a pendência de novo.
            if (! self::activeMember($tenantId, $current->createdById)) {
                if (! self::activeMember($tenantId, Ctx::userId())) {
                    throw Errors::rule('SEARCH_WITHOUT_OWNER', 'Quem criou esta busca não tem mais acesso ao escritório. Peça à coordenação do escritório para adicionar os processos pendentes.');
                }
                $current->createdById = Ctx::userId();
            }
            $current->update(['result' => $results, 'autoImportPending' => $missing]);
            $this->audit->log(['action' => 'lawsuitMonitor.autoImport.retry', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');

            return $current;
        });
        $this->enqueueAsCreator($row);

        return ['queued' => true];
    }

    public function settleAutoImport(string $id): void
    {
        Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            $this->locks->lockRow('LawsuitMonitor', $id, $tenantId);
            $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->whereNull('pausedAt')->first();
            if (! $row) {
                return;
            }
            $results = CourtLink::monitorResults($row->result);
            $pending = SearchAttempt::isPending($row->status) || self::hasOpen($results);
            $row->update(['autoImportPending' => $pending]);
            self::importSettled($tenantId, $results, $pending);
        });
    }

    public function jobAutoImport(array $data, JobHandle $job): mixed
    {
        return $this->matters->runAsJobUser($data, $job, fn () => $this->runAutoImport($data, $job));
    }

    private function runAutoImport(array $data, JobHandle $job): array
    {
        if (! FeatureAccess::enabled('lawsuitSearch', Ctx::tenantId())) {
            return ['skipped' => true];
        }

        $attempt = $data['attempt'] ?? 0;
        $row = LawsuitMonitor::query()->where('id', $data['id'])->where('autoImport', true)->whereNull('pausedAt')->where('searchAttempt', $attempt)->first();
        if (! $row) {
            return ['skipped' => true];
        }
        $item = CourtLink::monitorResults($row->result)[$data['index']] ?? null;
        if (! $item || ! self::awaitsImport($item)) {
            return ['skipped' => true];
        }
        try {
            // Dentro do try: perda de permissão também precisa registrar `importError` e encerrar a pendência.
            if (! Permissions::can(Ctx::member(), 'records.create')) {
                throw Errors::forbidden();
            }

            return $this->imports->importResult($data['id'], $data['index'], false, true, $row->searchAttempt);
        } catch (Throwable $error) {
            if ($error instanceof AppError && $error->errorCode === 'MONITOR_ALREADY_IMPORTED') {
                return ['skipped' => true];
            }
            if (! $this->attempt->searchIsActive($row->id, $row->searchAttempt)) {
                return ['skipped' => true];
            }
            if ($job->attemptsMade + 1 < $job->maxAttempts) {
                throw $error;
            }
            Db::tx(function () use ($row, $data, $error) {
                $tenantId = Ctx::tenantId();
                $this->locks->lockRow('LawsuitMonitor', $row->id, $tenantId);
                $latest = LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $tenantId)->whereNull('pausedAt')->where('searchAttempt', $row->searchAttempt)->first();
                if (! $latest) {
                    return;
                }
                $results = CourtLink::monitorResults($latest->result);
                if (isset($results[$data['index']]) && ! Js::truthy($results[$data['index']]['importedMatterId'] ?? null)) {
                    $results[$data['index']]['importError'] = $error instanceof AppError ? $error->getMessage() : 'Não foi possível adicionar este processo.';
                }
                $latest->update(['result' => $results, 'autoImportPending' => SearchAttempt::isPending($latest->status) || self::hasOpen($results)]);
            });
            throw $error;
        }
    }

    /**
     * Fim da importação de boas-vindas: o marco "processos importados" do funil (uma vez por escritório, só com ao menos
     * um processo importado). Roda depois do commit; uma falha ali não afeta a importação.
     *
     * @param  list<array<string, mixed>>  $results
     */
    public static function importSettled(string $tenantId, array $results, bool $pending): void
    {
        if ($pending) {
            return;
        }
        $imported = count(array_filter($results, static fn ($i) => Js::truthy($i['importedMatterId'] ?? null)));
        if ($imported > 0) {
            MarketingEvents::imported($tenantId, $imported);
        }
    }

    public static function hasOpen(array $results): bool
    {
        foreach ($results as $item) {
            if (self::awaitsImport($item)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Resultado que a importação automática ainda vai cadastrar: sem processo importado, sem erro e sem a marca `stale`
     * (busca por OAB: sem andamento conhecido há mais de dois anos, o acervo antigo que o JUS.BR lista). O parado
     * continua no resultado para importação manual.
     *
     * @param  array<string, mixed>  $item
     */
    public static function awaitsImport(array $item): bool
    {
        return ! Js::truthy($item['importedMatterId'] ?? null) && ! Js::truthy($item['importError'] ?? null) && ! Js::truthy($item['stale'] ?? null);
    }
}
