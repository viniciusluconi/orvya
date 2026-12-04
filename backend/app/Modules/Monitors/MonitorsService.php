<?php

namespace App\Modules\Monitors;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\CourtCodes;
use App\Core\Shared\CourtHearings;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Core\Support\RequestIntent;
use App\Models\Activity;
use App\Models\Contact;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\ProcessMonitoring;
use App\Models\StakeholderRole;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Marketing\MarketingEvents;
use App\Modules\Matters\AutomaticMovements;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtDataUtils;
use App\Modules\Matters\CourtLink;
use App\Modules\Matters\EngineCourtDataProvider;
use App\Modules\Matters\MattersService;
use App\Modules\Publications\PublicationLink;
use App\Modules\SearchApi\ModalityParameters;
use App\Modules\SearchApi\SearchApiService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * Busca automática de processos (monitors.service.ts): pesquisas não consomem vagas de monitoramento;
 * os resultados podem ser importados como processos monitorados.
 */
class MonitorsService
{
    public const IMPORT_JOB = 'monitors.import';

    /** `errorCode` da busca concluída cuja última releitura semanal por OAB falhou (a situação da busca não muda). */
    public const OAB_RERUN_FAILED = 'OAB_RERUN_FAILED';

    private const OAB_RERUN_FAILURE = 'A última releitura semanal da OAB não foi concluída. A próxima releitura procura de novo o mesmo período, sem perder processos.';

    private const RESULT_PAGE = 30;

    private const RESULT_PAGE_SIZES = [30, 60, 100];

    private const PENDING = Schemas::LAWSUIT_MONITOR_PENDING_STATUSES;

    private const MOVEMENTS_RETRY_LATER = ['SEARCH_SOURCE_UNAVAILABLE', 'RATE_LIMITED', 'UPSTREAM_ERROR', 'SEARCH_NOT_CONFIGURED', 'JUSBR_QUOTA', 'COURT_CAPACITY', 'SEARCH_SEALED', 'PROCESS_DAILY_LIMIT'];

    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private AlertsService $alerts,
        private JobsService $jobs,
        private CourtDataProvider $court,
        private SearchApiService $searchApi,
        private MattersService $matters,
    ) {}

    private static function isPending(string $status): bool
    {
        return in_array($status, self::PENDING, true);
    }

    private function lockRow(string $table, string $id, string $tenantId, string $connection = 'pgsql'): void
    {
        Database::connection($connection)->select("SELECT id FROM \"$table\" WHERE id = ? AND \"tenantId\" = ? FOR UPDATE", [$id, $tenantId]);
    }

    private function advisoryLock(string $key, string $connection = 'pgsql'): void
    {
        Database::connection($connection)->statement('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', [$key]);
    }

    /** O provedor real confere a busca no banco a cada etapa; o fictício chama a função. */
    private function activeCheck(string $id, int $attempt): mixed
    {
        return $this->court instanceof EngineCourtDataProvider
            ? ['lawsuitMonitorId' => $id, 'attempt' => $attempt]
            : fn () => $this->assertSearchActive($id, $attempt);
    }

    /** @param list<array<string, mixed>> $fresh @return list<array<string, mixed>> */
    public static function freshSinceKnown(array $fresh, Carbon $known): array
    {
        $since = $known->getTimestampMs() - 86_400_000;

        return array_values(array_filter($fresh, static fn ($m) => Carbon::parse($m['occurredAt'])->getTimestampMs() > $since));
    }

    /** @param list<array<string, mixed>> $fresh */
    private static function movementNoticeBody(array $fresh): string
    {
        usort($fresh, static fn ($a, $b) => Carbon::parse($b['occurredAt'])->getTimestampMs() <=> Carbon::parse($a['occurredAt'])->getTimestampMs());

        return $fresh !== [] ? CourtHearings::courtMovementText($fresh[0]['contentHtml']) : '';
    }

    public function credits(): array
    {
        $quota = $this->limits->monitoringQuotaView();

        return [...$quota, 'used' => $quota['active'], 'remaining' => $quota['available'], 'provider' => $this->court->name, 'sandbox' => $this->court->name === 'mock'];
    }

    /** Vínculos de monitoramento visíveis à pessoa. */
    private function monitoringList(array $q): array
    {
        $digits = Js::truthy($q['q'] ?? null) ? Validators::onlyDigits($q['q']) : '';
        $id = $q['id'] ?? null;
        $scope = static function ($w) use ($id, $digits) {
            $w->where('requested', true);
            if (Js::truthy($id)) {
                $w->where('id', $id);
            }
            if ($digits !== '') {
                $w->where('cnjNumber', 'like', "%$digits%");
            }
        };
        $linked = MonitoringTarget::query()->whereHas('monitoring', $scope)->distinct()->pluck('matterId')->all();
        $matters = $linked !== []
            ? Matter::query()->whereIn('id', $linked)->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->get(['id', 'title', 'createdById', 'responsibleId'])
            : collect();
        $byId = $matters->keyBy('id');
        $visibleIds = $byId->keys()->all();
        $where = static function ($w) use ($scope, $visibleIds) {
            $scope($w);
            $w->whereHas('targets', static fn ($t) => $t->whereIn('matterId', $visibleIds));
        };
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = ProcessMonitoring::query()->where($where)
            ->with(['targets' => static fn ($t) => $t->whereIn('matterId', $visibleIds)])
            ->orderByDesc('enabledAt')->orderByDesc('id')->offset($offset)->limit($q['limit'] + 1)->get()->all();
        $total = ProcessMonitoring::query()->where($where)->count();
        $page = Pagination::toPage($rows, $offset, $q['limit'], $total);
        $member = Ctx::member();

        return [...$page, 'items' => array_map(static function (ProcessMonitoring $row) use ($byId, $member) {
            $targets = $row->targets;
            $matter = $byId[$targets[0]->matterId];
            $signaled = $row->signalAt && (! $row->lastCompleteAt || $row->signalAt->gt($row->lastCompleteAt));
            $queued = $signaled && (! $row->lastAttemptAt || $row->signalAt->gt($row->lastAttemptAt));
            $status = match (true) {
                (bool) $row->suspended => 'SUSPENDED',
                $queued => 'QUEUED',
                $signaled => 'RUNNING',
                Js::truthy($row->lastError) && ! MonitoringSchedule::isDeferralMessage($row->lastError) => 'FAILED',
                $row->initialized && $targets->every(static fn ($item) => $item->initialized) => 'LINKED',
                default => 'PENDING',
            };
            $cnjFormatted = Validators::formatCnj($row->cnjNumber);

            return [
                'id' => 'monitoring:'.$row->id,
                'mode' => 'LINK',
                'status' => $status === 'FAILED' ? 'FAILED' : ($queued || $status === 'PENDING' ? 'QUEUED' : ($status === 'RUNNING' ? 'RUNNING' : 'LINKED')),
                'monitoringStatus' => $status,
                'canRetry' => ! $row->suspended && $targets->contains(static fn ($item) => isset($byId[$item->matterId]) && Permissions::canEditRecord($member, $byId[$item->matterId])),
                'cnjNumber' => $row->cnjNumber,
                'cnjFormatted' => $cnjFormatted,
                'oabNumber' => null,
                'oabUf' => null,
                'court' => null,
                'sourceLabel' => Js::truthy($row->lastSource) ? 'Monitoramento · '.str_replace(',', ', ', $row->lastSource) : 'Monitoramento automático',
                'matterId' => $matter->id,
                'matterTitle' => $matter->title,
                'createdAt' => $row->enabledAt,
                'lastSyncAt' => $row->lastCompleteAt,
                'nextAttemptAt' => $row->nextAttemptAt,
                'errorMessage' => $row->lastError,
                'resultCount' => $targets->count(),
                'importableCount' => 0,
                'resultNextCursor' => null,
                'result' => $targets->values()->map(static fn ($target, $index) => [
                    'resultIndex' => $index,
                    'cnjNumber' => $row->cnjNumber,
                    'cnjFormatted' => $cnjFormatted,
                    'title' => $byId[$target->matterId]->title ?? $matter->title,
                    'importedMatterId' => $target->matterId,
                    'importedMatterTitle' => $byId[$target->matterId]->title ?? null,
                    'parties' => [],
                ])->all(),
            ];
        }, $page['items'])];
    }

    /** @param array{code: ?string, name: ?string}|Court|null $court */
    private function sourceLabel(LawsuitMonitor $row, mixed $court): string
    {
        $courtName = $court?->code ?? $court?->name ?? null;
        if ($row->mode === 'CNJ') {
            return 'Automática pelo número';
        }
        if ($row->mode === 'OAB_BATCH') {
            return Js::truthy($courtName) ? "DJEN · $courtName" : 'DJEN · Todos os tribunais';
        }
        if ($row->mode === 'COURT_SELECTION') {
            return Js::truthy($courtName) ? "$courtName · somente este tribunal" : 'Tribunal escolhido';
        }
        try {
            $modality = Js::truthy($row->modalityId) ? $this->searchApi->modalityById($row->modalityId) : null;
        } catch (Throwable) {
            $modality = null;
        }
        if (! $modality) {
            return 'Fonte específica';
        }

        return $modality['group'] === 'NACIONAL' ? $modality['label'] : $modality['group'].' · '.$modality['label'];
    }

    public function list(array $q): array
    {
        $id = $q['id'] ?? null;
        $mode = $q['mode'] ?? null;
        $status = $q['status'] ?? null;
        if ($mode === 'LINKS' || ($id !== null && str_starts_with($id, 'monitoring:'))) {
            return $this->monitoringList([...$q, 'id' => $id !== null ? (string) preg_replace('/^monitoring:/', '', $id) : null]);
        }
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $where = static function ($w) use ($mode, $status, $q, $id) {
            if ($mode === 'INDIVIDUAL' || $mode === 'BATCH') {
                $w->whereIn('mode', Schemas::lawsuitSearchGroupModes($mode));
            } elseif ($mode) {
                $w->where('mode', $mode);
            }
            if ($status === 'PAUSED') {
                $w->whereNotNull('pausedAt');
            } elseif ($status) {
                $w->whereNull('pausedAt');
            }
            if ($status === 'PENDING') {
                $w->whereIn('status', self::PENDING);
            } elseif ($status === 'LINKED') {
                $w->whereIn('status', ['LINKED', 'ACTIVE']);
            } elseif ($status && $status !== 'PAUSED') {
                $w->where('status', $status);
            }
            if (Js::truthy($q['q'] ?? null)) {
                $digits = Validators::onlyDigits($q['q']);
                $oab = mb_strtoupper((string) preg_replace('/[.\s\/-]/', '', $q['q']), 'UTF-8');
                $w->where(static function ($or) use ($digits, $oab) {
                    if ($digits !== '') {
                        $or->orWhere('cnjNumber', 'like', '%'.Db::likeEscape($digits).'%');
                    }
                    $or->orWhere('oabNumber', 'like', '%'.Db::likeEscape($oab).'%');
                });
            }
            if ($id !== null) {
                $w->where('id', $id);
            }
        };
        $rows = LawsuitMonitor::query()->where($where)->orderByDesc('createdAt')->orderByDesc('id')->offset($offset)->limit($q['limit'] + 1)->get()->all();
        $total = LawsuitMonitor::query()->where($where)->count();
        $page = Pagination::toPage($rows, $offset, $q['limit'], $total);
        $includeResults = ! empty($q['includeResults']);
        $parsed = array_map(static fn (LawsuitMonitor $row) => ['row' => $row, 'results' => CourtLink::monitorResults($row->result)], $page['items']);
        $courtIds = array_values(array_unique(array_filter(array_map(static fn ($r) => $r->courtId, $page['items']))));
        $courtBy = $courtIds !== [] ? Court::admin()->whereIn('id', $courtIds)->get(['id', 'code', 'name'])->keyBy('id') : collect();
        $matterIds = [];
        foreach ($parsed as ['row' => $row, 'results' => $results]) {
            if (Js::truthy($row->matterId)) {
                $matterIds[$row->matterId] = true;
            }
            if ($includeResults) {
                foreach ($results as $item) {
                    if (Js::truthy($item['importedMatterId'] ?? null)) {
                        $matterIds[$item['importedMatterId']] = true;
                    }
                }
            }
        }
        $matterBy = $matterIds !== []
            ? Matter::query()->whereIn('id', array_keys($matterIds))->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->pluck('title', 'id')
            : collect();
        $resultOffset = Pagination::decodeCursor($q['resultCursor'] ?? null);
        $resultPage = in_array($q['resultLimit'] ?? 0, self::RESULT_PAGE_SIZES, true) ? $q['resultLimit'] : self::RESULT_PAGE;
        $member = Ctx::member();

        return [...$page, 'items' => array_map(function ($entry) use ($courtBy, $matterBy, $includeResults, $resultOffset, $resultPage, $member) {
            ['row' => $row, 'results' => $results] = $entry;
            $fields = $row->toArray();
            unset($fields['providerSearchId'], $fields['result'], $fields['parameters']);
            $court = Js::truthy($row->courtId) ? ($courtBy[$row->courtId] ?? null) : null;
            $imported = static fn ($item) => Js::truthy($item['importedMatterId'] ?? null);
            $isCnj = Js::truthy($row->cnjNumber) && preg_match('/^\d{20}$/D', $row->cnjNumber);
            $hasMatter = Js::truthy($row->matterId) && isset($matterBy[$row->matterId]);

            return [
                ...$fields,
                'status' => $row->pausedAt ? 'PAUSED' : ($row->status === 'ACTIVE' ? 'LINKED' : $row->status),
                'canManage' => Permissions::canDeleteRecord($member, ['createdById' => $row->createdById ?? '']),
                'canPause' => ! $row->pausedAt && (self::isPending($row->status) || $row->autoImportPending),
                'canResume' => (bool) $row->pausedAt,
                'cnjFormatted' => $isCnj ? Validators::formatCnj($row->cnjNumber) : $row->cnjNumber,
                'court' => Js::truthy($row->courtId) ? ['id' => $row->courtId, 'code' => $court?->code, 'name' => $court?->name] : null,
                'sourceLabel' => $this->sourceLabel($row, $court),
                'matterId' => $hasMatter ? $row->matterId : null,
                'matterTitle' => $hasMatter ? $matterBy[$row->matterId] : null,
                'resultCount' => count($results),
                'importedCount' => count(array_filter($results, $imported)),
                'importFailedCount' => count(array_filter($results, static fn ($item) => Js::truthy($item['importError'] ?? null))),
                'importableCount' => count(array_filter($results, static fn ($item) => ! $imported($item))),
                'resultNextCursor' => $includeResults ? Pagination::toPage(array_slice($results, $resultOffset, $resultPage + 1), $resultOffset, $resultPage, count($results))['nextCursor'] : null,
                'result' => $includeResults ? array_map(static function ($item, $index) use ($resultOffset, $matterBy) {
                    unset($item['movements']);
                    $mid = $item['importedMatterId'] ?? null;
                    $visible = Js::truthy($mid) && isset($matterBy[$mid]);
                    // Resultados gravados antes da normalização também aparecem com o juízo no formato do app.
                    $court = CourtNames::normalizeMatter([$item['courtBranch'] ?? null, $item['courtForum'] ?? null], [
                        'actionType' => $item['actionType'] ?? null,
                        'cnjNumber' => $item['cnjNumber'] ?? null,
                        'courtCode' => $item['courtCode'] ?? null,
                        'instance' => $item['instance'] ?? null,
                    ]);

                    return [...$item, 'courtCode' => CourtCodes::normalize(is_string($item['courtCode'] ?? null) ? $item['courtCode'] : null), 'courtBranch' => $court ?? '', 'courtForum' => '', 'resultIndex' => $resultOffset + $index, 'cnjFormatted' => Validators::formatCnj($item['cnjNumber']), 'importedMatterId' => $visible ? $mid : null, 'importedMatterTitle' => $visible ? $matterBy[$mid] : null];
                }, array_slice($results, $resultOffset, $resultPage), array_keys(array_slice($results, $resultOffset, $resultPage))) : [],
            ];
        }, $parsed)];
    }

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
        $this->enqueueSearch($row->id, $row->searchAttempt);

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

    public function welcomeOabStatus(): ?array
    {
        $row = LawsuitMonitor::query()->where('autoImport', true)->where('createdById', Ctx::userId())->orderByDesc('createdAt')->first();
        if (! $row) {
            return null;
        }
        $results = CourtLink::monitorResults($row->result);
        $imported = count(array_filter($results, static fn ($i) => Js::truthy($i['importedMatterId'] ?? null)));
        $matterIds = array_values(array_unique(array_filter(array_map(static fn ($i) => $i['importedMatterId'] ?? null, $results), Js::truthy(...))));
        // O suspenso pela cota não conta: está fora das vagas do plano.
        $monitored = $matterIds === [] ? 0 : Matter::query()->whereIn('id', $matterIds)->whereNull('deletedAt')->where('isMonitored', true)
            ->where(static fn ($w) => $w->whereNull('monitorStatus')->orWhere('monitorStatus', '<>', 'SUSPENDED'))->count();

        return [
            'id' => $row->id, 'status' => $row->pausedAt ? 'PAUSED' : $row->status, 'pending' => ! $row->pausedAt && $row->autoImportPending,
            'found' => count($results), 'imported' => $imported, 'monitored' => $monitored,
            'monitoringFull' => $monitored < $imported && $this->limits->monitoringQuotaView()['available'] === 0,
            'failed' => count(array_filter($results, static fn ($i) => Js::truthy($i['importError'] ?? null))), 'errorMessage' => $row->errorMessage,
        ];
    }

    /** Mescla sob lock para preservar os IDs importados por outro worker e manter índices estáveis. */
    private function persistSearchResults(string $id, int $attempt, array $incoming, bool $finished = false): ?LawsuitMonitor
    {
        return Db::tx(function () use ($id, $attempt, $incoming, $finished) {
            $tenantId = Ctx::tenantId();
            $this->lockRow('LawsuitMonitor', $id, $tenantId);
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
                $remaining = $remaining || self::awaitsImport($item);
            }
            $data = ['result' => $results];
            if ($finished) {
                $data += [
                    'status' => $results !== [] ? ($row->autoImport && $allImported && $anyImported ? 'LINKED' : 'FOUND') : 'NOT_FOUND',
                    'autoImportPending' => $row->autoImport && $remaining, 'lastSyncAt' => Carbon::now(), 'finishedAt' => Carbon::now(), 'errorCode' => null, 'errorMessage' => null,
                ];
            }
            $row->update($data);

            return $row;
        });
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
                $creator = Js::truthy($row->createdById) ? Membership::admin()->where('tenantId', $row->tenantId)->where('userId', $row->createdById)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
                    ->whereHas('user', static fn ($u) => $u->where('isActive', true))->first(['userId']) : null;
                // Sem quem criou, `runAsJobUser` recusaria o job: o cron o recriaria a cada minuto.
                if (! $creator) {
                    $this->closeAutoImport($row->id, $row->tenantId);

                    continue;
                }
                Ctx::runAsTenant($row->tenantId, function () use ($row) {
                    $this->enqueueAutoImports($row);
                    $this->settleAutoImport($row->id);
                }, ['userId' => $row->createdById]);
            } catch (Throwable $e) {
                Log::error("monitors.auto-import.recover {$row->id}: ".$e->getMessage());
            }
        }

        return null;
    }

    private function closeAutoImport(string $id, string $tenantId): void
    {
        Ctx::runAsTenant($tenantId, fn () => Db::tx(function () use ($id, $tenantId) {
            $this->lockRow('LawsuitMonitor', $id, $tenantId);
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
            $this->lockRow('LawsuitMonitor', $id, $tenantId);
            $current = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->where('createdById', Ctx::userId())->first();
            if (! $current) {
                throw Errors::notFound('Busca não encontrada.');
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
            $current->update(['result' => $results, 'autoImportPending' => $missing]);
            $this->audit->log(['action' => 'lawsuitMonitor.autoImport.retry', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');

            return $current;
        });
        $this->enqueueAutoImports($row);

        return ['queued' => true];
    }

    private function settleAutoImport(string $id): void
    {
        Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            $this->lockRow('LawsuitMonitor', $id, $tenantId);
            $row = LawsuitMonitor::query()->where('id', $id)->where('tenantId', $tenantId)->where('autoImport', true)->whereNull('pausedAt')->first();
            if (! $row) {
                return;
            }
            $results = CourtLink::monitorResults($row->result);
            $pending = self::isPending($row->status) || self::hasOpen($results);
            $row->update(['autoImportPending' => $pending]);
            self::importSettled($tenantId, $results, $pending);
        });
    }

    /**
     * Fim da importação de boas-vindas: o marco "processos importados" do funil (uma vez por escritório, só com ao menos
     * um processo importado). Roda depois do commit; uma falha ali não afeta a importação.
     *
     * @param  list<array<string, mixed>>  $results
     */
    private static function importSettled(string $tenantId, array $results, bool $pending): void
    {
        if ($pending) {
            return;
        }
        $imported = count(array_filter($results, static fn ($i) => Js::truthy($i['importedMatterId'] ?? null)));
        if ($imported > 0) {
            MarketingEvents::imported($tenantId, $imported);
        }
    }

    private static function hasOpen(array $results): bool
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
    private static function awaitsImport(array $item): bool
    {
        return ! Js::truthy($item['importedMatterId'] ?? null) && ! Js::truthy($item['importError'] ?? null) && ! Js::truthy($item['stale'] ?? null);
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

            return $this->importResult($data['id'], $data['index'], false, true, $row->searchAttempt);
        } catch (Throwable $error) {
            if ($error instanceof AppError && $error->errorCode === 'MONITOR_ALREADY_IMPORTED') {
                return ['skipped' => true];
            }
            if (! $this->searchIsActive($row->id, $row->searchAttempt)) {
                return ['skipped' => true];
            }
            if ($job->attemptsMade + 1 < $job->maxAttempts) {
                throw $error;
            }
            Db::tx(function () use ($row, $data, $error) {
                $tenantId = Ctx::tenantId();
                $this->lockRow('LawsuitMonitor', $row->id, $tenantId);
                $latest = LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $tenantId)->whereNull('pausedAt')->where('searchAttempt', $row->searchAttempt)->first();
                if (! $latest) {
                    return;
                }
                $results = CourtLink::monitorResults($latest->result);
                if (isset($results[$data['index']]) && ! Js::truthy($results[$data['index']]['importedMatterId'] ?? null)) {
                    $results[$data['index']]['importError'] = $error instanceof AppError ? $error->getMessage() : 'Não foi possível adicionar este processo.';
                }
                $latest->update(['result' => $results, 'autoImportPending' => self::isPending($latest->status) || self::hasOpen($results)]);
            });
            throw $error;
        }
    }

    private function requireAvailableModality(string $id, string $field): array
    {
        $modality = $this->searchApi->modalityWithAvailability($id);
        if (! $modality) {
            throw Errors::field($field, 'Modalidade inexistente.');
        }
        if (($modality['availability']['state'] ?? null) === 'disabled') {
            throw Errors::rule('SEARCH_UNAVAILABLE', $modality['availability']['message'] ?? 'Esta forma de busca está desativada no momento.');
        }

        return $modality;
    }

    private function oabPlans(string $oabNumber, string $oabUf, array $courtIds, string $field): array
    {
        $this->requireAvailableModality(Schemas::OAB_SEARCH_MODALITY_ID, $field);
        $ids = array_values(array_unique($courtIds));
        $courts = $ids !== [] ? Court::admin()->whereIn('id', $ids)->get(['id']) : collect();
        if ($courts->count() !== count($ids)) {
            throw Errors::field($field, 'Tribunal ou órgão não encontrado.');
        }
        $base = ['mode' => 'OAB_BATCH', 'cnjNumber' => null, 'oabNumber' => $oabNumber, 'oabUf' => $oabUf, 'modalityId' => Schemas::OAB_SEARCH_MODALITY_ID, 'parameters' => ['numero' => $oabNumber, 'uf' => $oabUf]];

        return $courts->isNotEmpty() ? $courts->map(static fn ($court) => [...$base, 'courtId' => $court->id])->all() : [[...$base, 'courtId' => null]];
    }

    private function planSearches(array $b): array
    {
        $none = ['courtId' => null, 'cnjNumber' => null, 'oabNumber' => null, 'oabUf' => null, 'modalityId' => null, 'parameters' => null];
        if ($b['mode'] === 'CNJ') {
            return array_map(static fn ($cnj) => [...$none, 'mode' => 'CNJ', 'cnjNumber' => $cnj], array_values(array_unique(Schemas::splitCnjList($b['cnjNumbers']))));
        }
        if ($b['mode'] === 'OAB_BATCH') {
            return $this->oabPlans($b['oabNumber'], $b['oabUf'], $b['courtIds'], 'courtIds');
        }
        if ($b['mode'] === 'COURT_SELECTION') {
            if ($b['searchType'] === 'OAB') {
                return $this->oabPlans(mb_strtoupper((string) preg_replace('/[.\s\/-]/', '', $b['oabNumber'] ?? ''), 'UTF-8'), Js::truthy($b['oabUf'] ?? null) ? $b['oabUf'] : '', [$b['courtId']], 'courtId');
            }
            $court = Court::admin()->find($b['courtId'], ['id']);
            if (! $court) {
                throw Errors::field('courtId', 'Tribunal ou órgão não encontrado.');
            }

            return [[...$none, 'mode' => 'COURT_SELECTION', 'courtId' => $court->id, 'cnjNumber' => Validators::onlyDigits($b['cnjNumber'] ?? '')]];
        }
        $modality = $this->requireAvailableModality($b['modalityId'], 'modalityId');
        $validated = ModalityParameters::validate($modality, $b['parameters']);
        if (! $validated['ok']) {
            $errors = [];
            foreach ($validated['fields'] as $name => $message) {
                $errors[] = ['path' => "parameters.$name", 'message' => $message];
            }
            throw Errors::validation($errors, 'Confira os campos da busca.');
        }
        $values = $validated['values'];
        if ($modality['source'] === 'OAB') {
            return $this->oabPlans($values['numero'], $values['uf'], [], 'modalityId');
        }

        return [[...$none, 'mode' => 'MODALITY', 'cnjNumber' => $modality['source'] === 'STF' ? $values['classe'].'-'.$values['numero'] : $values['numero'], 'modalityId' => $modality['id'], 'parameters' => $values]];
    }

    public function create(array $b, ?string $key = null): array
    {
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        if (Js::truthy($key)) {
            $previous = Db::tx(static fn () => RequestIntent::find($key, 'lawsuitMonitor.create', $b));
            if ($previous) {
                return $this->createdSearches($previous['ids'], $userId);
            }
        }
        $plans = $this->planSearches($b);
        $searchGroupId = count($plans) > 1 && $plans[0]['mode'] === 'OAB_BATCH' ? (string) Str::uuid() : null;
        $receipt = Db::tx(fn () => RequestIntent::accept($key, 'lawsuitMonitor.create', $b, function () use ($plans, $tenantId, $userId, $searchGroupId, $b) {
            $ids = [];
            foreach ($plans as $plan) {
                $ids[] = LawsuitMonitor::query()->create([
                    'tenantId' => $tenantId, 'searchGroupId' => $searchGroupId, 'mode' => $plan['mode'], 'courtId' => $plan['courtId'],
                    'cnjNumber' => $plan['cnjNumber'], 'oabNumber' => $plan['oabNumber'], 'oabUf' => $plan['oabUf'], 'modalityId' => $plan['modalityId'],
                    'parameters' => $plan['parameters'], 'status' => 'QUEUED', 'result' => [], 'creditsUsed' => 0, 'createdById' => $userId,
                ])->id;
            }
            $this->audit->log(['action' => 'lawsuitMonitor.create', 'entity' => 'LawsuitMonitor', 'after' => ['mode' => $b['mode'], 'recordedMode' => $plans[0]['mode'], 'count' => count($ids), 'ids' => $ids]], 'pgsql');

            return $ids;
        }));

        return $this->createdSearches($receipt['ids'], $userId);
    }

    private function createdSearches(array $ids, string $userId): array
    {
        $created = LawsuitMonitor::query()->whereIn('id', $ids)->where('createdById', $userId)->get();
        if ($created->count() !== count($ids)) {
            throw Errors::conflict('REQUEST_RESOURCE_REMOVED', 'Uma busca desta solicitação foi removida. Consulte os resultados antes de iniciar outra.');
        }
        foreach ($created as $row) {
            $this->enqueueSearch($row->id, $row->searchAttempt);
        }

        return [
            'items' => $created->map(static function ($row) {
                $data = $row->toArray();
                unset($data['providerSearchId']);

                return $data;
            })->all(),
            'creditsUsed' => 0,
            'credits' => $this->credits(),
        ];
    }

    public function detail(string $id, ?string $resultCursor = null, int|float|null $resultLimit = null): array
    {
        $page = $this->list(['id' => $id, 'limit' => 1, 'includeResults' => true, 'resultCursor' => $resultCursor, 'resultLimit' => $resultLimit]);
        if ($page['items'] === []) {
            throw Errors::notFound('Busca não encontrada.');
        }

        return $page['items'][0];
    }

    private function enqueueSearch(string $id, int $attempt): void
    {
        try {
            if (! $this->searchIsActive($id, $attempt)) {
                return;
            }
            $this->jobs->enqueue('monitors.search', ['id' => $id, 'attempt' => $attempt], ['jobId' => "monitor-search-$id-$attempt", 'attempts' => 5, 'backoff' => ['type' => 'exponential', 'delay' => 10000]]);
        } catch (Throwable) {
            Log::warning("Busca $id aguarda recuperação da fila.");
        }
    }

    public function recoverSearches(): array
    {
        $rows = LawsuitMonitor::admin()->whereIn('status', self::PENDING)->whereNull('pausedAt')->where('updatedAt', '<', Carbon::now()->subMilliseconds(60000))
            ->orderBy('updatedAt')->limit(100)->get(['id', 'tenantId', 'searchAttempt', 'createdById']);
        foreach ($rows as $row) {
            Ctx::runAsTenant($row->tenantId, function () use ($row) {
                try {
                    $job = $this->jobs->status("monitor-search-{$row->id}-{$row->searchAttempt}");
                    if ($job && in_array($job['state'], ['failed', 'completed'], true)) {
                        LawsuitMonitor::query()->where('id', $row->id)->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->whereIn('status', self::PENDING)->update([
                            'status' => 'FAILED', 'creditsUsed' => 0, 'errorCode' => 'SEARCH_INTERRUPTED',
                            'errorMessage' => 'A consulta foi interrompida. Tente novamente para retomar o acompanhamento.', 'finishedAt' => Carbon::now(),
                        ]);
                    } else {
                        $this->enqueueSearch($row->id, $row->searchAttempt);
                    }
                } catch (Throwable) {
                    Log::warning("Recuperação da busca {$row->id} aguarda a fila.");
                }
            }, $row->createdById ? ['userId' => $row->createdById] : []);
        }

        return ['pending' => $rows->count()];
    }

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
        if (self::isPending($row->status)) {
            return $this->detail($id);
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
        $this->enqueueSearch($next->id, $next->searchAttempt);

        return $this->detail($id);
    }

    private function lockSearch(string $id): LawsuitMonitor
    {
        $tenantId = Ctx::tenantId();
        $this->lockRow('LawsuitMonitor', $id, $tenantId);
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
            if (! self::isPending($row->status) && ! $row->autoImportPending) {
                throw Errors::conflict('SEARCH_ALREADY_FINISHED', 'Esta busca já foi concluída.');
            }
            LawsuitMonitor::query()->where('id', $id)->update(['pausedAt' => Carbon::now(), 'searchAttempt' => Database::raw('"searchAttempt" + 1')]);
            $this->audit->log(['action' => 'lawsuitMonitor.pause', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');
        });

        return $this->detail($id);
    }

    public function resume(string $id): array
    {
        $row = Db::tx(function () use ($id) {
            $current = $this->lockSearch($id);
            if (! $current->pausedAt) {
                return null;
            }
            $data = ['pausedAt' => null];
            if (self::isPending($current->status)) {
                $data += ['status' => 'QUEUED', 'startedAt' => null, 'finishedAt' => null];
            }
            $current->update($data);
            $this->audit->log(['action' => 'lawsuitMonitor.resume', 'entity' => 'LawsuitMonitor', 'entityId' => $id], 'pgsql');

            return $current;
        });
        if ($row) {
            if (self::isPending($row->status)) {
                $this->enqueueSearch($row->id, $row->searchAttempt);
            }
            if ($row->autoImportPending) {
                $this->enqueueAutoImports($row);
            }
        }

        return $this->detail($id);
    }

    private function searchIsActive(string $id, int $attempt): bool
    {
        return LawsuitMonitor::query()->where('id', $id)->where('searchAttempt', $attempt)->whereNull('pausedAt')->exists();
    }

    private function assertSearchActive(string $id, int $attempt): void
    {
        if (! $this->searchIsActive($id, $attempt)) {
            throw Errors::conflict('SEARCH_STOPPED', 'A execução desta busca foi pausada ou removida.');
        }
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
            return $this->detail('monitoring:'.$id);
        }
        $now = Carbon::now();
        Db::tx(function () use ($id, $tenantId, $row, $now) {
            $this->advisoryLock($tenantId.':monitoring-quota');
            $changed = ProcessMonitoring::query()->where('id', $id)->where('tenantId', $tenantId)->where('requested', true)->where('suspended', false)->where('generation', $row->generation)->where('signalAt', $row->signalAt)
                ->update(['generation' => Database::raw('"generation" + 1'), 'signalAt' => $now, 'nextAttemptAt' => $now]);
            if (! $changed) {
                throw Errors::conflict('MONITORING_CHANGED', 'O monitoramento foi alterado. Atualize a lista e tente novamente.');
            }
            $this->audit->log(['action' => 'monitoring.retry', 'entity' => 'ProcessMonitoring', 'entityId' => $id], 'pgsql');
        });

        return $this->detail('monitoring:'.$id);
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
        $row = LawsuitMonitor::query()->where($active)->whereIn('status', self::PENDING)->first();
        if (! $row) {
            return ['skipped' => true];
        }
        if (! LawsuitMonitor::query()->where($active)->whereIn('status', self::PENDING)->update(['status' => 'RUNNING', 'startedAt' => $row->startedAt ?? Carbon::now()])) {
            return ['skipped' => true];
        }
        $stopped = static fn () => Errors::conflict('SEARCH_STOPPED', 'A execução desta busca foi pausada ou removida.');
        $options = [
            'selectedSource' => $row->mode === 'COURT_SELECTION',
            'modalityId' => $row->modalityId,
            'parameters' => Js::obj($row->parameters ?? []),
            'idempotencyKey' => "orvya:monitor:$id:$attempt",
            'resumeSearchId' => $row->providerSearchId,
            'assertActive' => $this->activeCheck($id, $attempt),
            'onResults' => function (array $items) use ($id, $attempt, $row, $stopped) {
                $eligible = $row->autoImport ? array_values(array_filter($items, static fn ($item) => CourtDataUtils::hasRegistrablePoles($item['parties'] ?? []))) : $items;
                $saved = $this->persistSearchResults($id, $attempt, $eligible);
                if (! $saved) {
                    throw $stopped();
                }
                if ($row->autoImport) {
                    $this->enqueueAutoImports($saved, array_map(static fn ($item) => $item['cnjNumber'], $items));
                }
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
            if (! $this->searchIsActive($id, $attempt)) {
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
                $this->settleAutoImport($id);
            }
            if ($failed) {
                $this->notifyFinished($row, 'Busca de processos não concluída', $failure->getMessage());
            }

            return $failed ? ['status' => 'FAILED'] : ['skipped' => true];
        }
        $eligible = $row->autoImport ? array_values(array_filter($result, static fn ($item) => CourtDataUtils::hasRegistrablePoles($item['parties'] ?? []))) : $result;
        $saved = $this->persistSearchResults($id, $attempt, $eligible, true);
        if ($saved?->autoImport) {
            $this->enqueueAutoImports($saved);
        }
        if ($saved) {
            $count = count(CourtLink::monitorResults($saved->result));
            $this->notifyFinished($row, 'Busca de processos concluída', $saved->autoImport ? 'Os processos elegíveis estão sendo adicionados ao escritório e monitorados até o limite do plano.' : ($count ? "$count processo(s) encontrado(s)." : 'Nenhum processo encontrado.'));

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

    public function importResult(string $id, int $resultIndex, bool $monitor = false, bool $automatic = false, ?int $expectedAttempt = null): array
    {
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $mon = LawsuitMonitor::query()->where('id', $id)->first();
        if (! $mon) {
            throw Errors::notFound('Busca não encontrada.');
        }
        if ($mon->pausedAt) {
            throw Errors::conflict('SEARCH_PAUSED', 'Retome a busca antes de importar os resultados.');
        }
        if ($expectedAttempt !== null && $mon->searchAttempt !== $expectedAttempt) {
            throw Errors::conflict('SEARCH_STOPPED', 'A execução desta busca foi alterada.');
        }
        if (self::isPending($mon->status) && ! ($automatic && $mon->autoImport)) {
            throw Errors::conflict('SEARCH_PENDING', 'A busca ainda está em andamento.');
        }
        $results = CourtLink::monitorResults($mon->result);
        $item = $results[$resultIndex] ?? null;
        if (! $item) {
            throw Errors::rule('MONITOR_RESULT_NOT_FOUND', 'Nenhum processo encontrado nesta busca para importar.');
        }
        if (Js::truthy($item['importedMatterId'] ?? null)) {
            $visible = Matter::query()->where('id', $item['importedMatterId'])->whereNull('deletedAt')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->first(['id']);
            if (! $visible && Matter::query()->where('id', $item['importedMatterId'])->whereNull('deletedAt')->exists()) {
                throw Errors::notFound('Processo não encontrado.');
            }
            if ($visible) {
                throw Errors::conflict('MONITOR_ALREADY_IMPORTED', 'Este processo já foi importado.', ['matterId' => $visible->id]);
            }
        }
        $resultCourt = CourtLink::resolveResultCourt($item['courtCode'] ?? null, $mon->courtId);
        $courtCode = $resultCourt?->code ?? ($item['courtCode'] ?? null);
        $movementsPending = false;
        if (! empty($item['provenance']['complete']) && Js::truthy($item['movements'] ?? null)) {
            $movements = $item['movements'];
        } else {
            try {
                $movements = $this->court->fetchMovements($item['cnjNumber'], $courtCode, null, [
                    'automatic' => true, 'selectedSource' => $mon->mode === 'COURT_SELECTION', 'modalityId' => $mon->modalityId, 'parameters' => Js::obj($mon->parameters ?? []),
                ]);
            } catch (AppError $error) {
                if (! in_array($error->errorCode, self::MOVEMENTS_RETRY_LATER, true)) {
                    throw $error;
                }
                Log::warning("Andamentos de {$item['cnjNumber']} ficam para a próxima sincronização: {$error->errorCode}");
                $source = $item['provenance']['source'] ?? null;
                $movements = array_map(static fn ($movement) => [...$movement, 'source' => $movement['source'] ?? $source], $item['movements'] ?? []);
                $movementsPending = true;
            }
        }
        $lastAt = null;
        foreach ($movements as $movement) {
            $at = Carbon::parse($movement['occurredAt'])->utc();
            if (! $lastAt || $at->gt($lastAt)) {
                $lastAt = $at;
            }
        }
        $visibility = ActivityUtils::visibleMatterWhere(Ctx::member());
        $existing = Matter::query()->where('cnjNumber', $item['cnjNumber'])->whereNull('deletedAt')->first();
        if ($existing && ! Matter::query()->where('id', $existing->id)->where($visibility)->exists()) {
            throw Errors::notFound('Processo não encontrado.');
        }
        if ($existing && ! Permissions::canEditRecord(Ctx::member(), $existing)) {
            throw Errors::forbidden();
        }

        $monitorRequested = $monitor || Schemas::lawsuitSearchMonitorsOnImport($mon->mode);
        // A busca de boas-vindas liga o monitoramento dos processos que ela cadastra, enquanto houver vaga no plano.
        // Um processo já cadastrado fica como o escritório o deixou, e um CNJ inválido entra sem monitoramento.
        $monitorCreated = $automatic && $mon->autoImport && Validators::isValidCnj($item['cnjNumber']);
        $notice = null;
        $matter = Db::tx(function () use ($tenantId, $userId, $mon, $item, $resultIndex, $results, $resultCourt, $movements, $movementsPending, $lastAt, $monitorRequested, $monitorCreated, &$notice, &$existing, $visibility) {
            // A cota vem antes do bloqueio da importação, na mesma ordem das demais ativações.
            if ($monitorRequested || $monitorCreated) {
                $this->limits->reconcileMonitoring($tenantId);
            }
            $this->advisoryLock($tenantId.':import:'.$item['cnjNumber']);
            // O JSON de resultados é regravado inteiro: importações de outros itens da mesma busca esperam esta.
            $this->lockRow('LawsuitMonitor', $mon->id, $tenantId);
            $latest = LawsuitMonitor::query()->where('id', $mon->id)->where('tenantId', $tenantId)->first();
            if (! $latest) {
                throw Errors::notFound('Busca não encontrada.');
            }
            if ($latest->pausedAt || $latest->searchAttempt !== $mon->searchAttempt) {
                throw Errors::conflict('SEARCH_STOPPED', 'A execução desta busca foi pausada ou alterada.');
            }
            $latestResults = CourtLink::monitorResults($latest->result);
            $importedId = $latestResults[$resultIndex]['importedMatterId'] ?? null;
            if (Js::truthy($importedId) && Matter::query()->where('id', $importedId)->where('tenantId', $tenantId)->whereNull('deletedAt')->exists()) {
                throw Errors::conflict('MONITOR_ALREADY_IMPORTED', 'Este processo já foi importado.');
            }
            $existing = Matter::query()->where('tenantId', $tenantId)->where('cnjNumber', $item['cnjNumber'])->whereNull('deletedAt')->first();
            if ($existing && ! Matter::query()->where('id', $existing->id)->where('tenantId', $tenantId)->where($visibility)->exists()) {
                throw Errors::notFound('Processo não encontrado.');
            }
            if ($existing && ! Permissions::canEditRecord(Ctx::member(), $existing)) {
                throw Errors::forbidden();
            }
            if ($existing) {
                if ($resultCourt) {
                    Matter::query()->where('id', $existing->id)->where('tenantId', $tenantId)->update(['courtId' => $resultCourt->id]);
                }
                $matterId = $existing->id;
            } else {
                $matterId = $this->createImportedMatter($tenantId, $userId, $item, $resultCourt, $lastAt);
            }
            $monitoring = $monitorRequested || ($monitorCreated && ! $existing)
                ? $this->limits->activateMonitoring(['matterId' => $matterId, 'cnjNumber' => $item['cnjNumber']], true)
                : (bool) ($existing?->isMonitored ?? false);
            if ($monitoring) {
                $this->limits->reconcileMonitoring($tenantId);
            }
            // Processo já monitorado e com a carga histórica feita: o que esta importação trouxer de novo é novidade.
            $historyLoaded = $existing && MonitoringTarget::query()->where('tenantId', $tenantId)->where('matterId', $matterId)->whereNull('instanceId')->where('initialized', true)->exists();
            $knownAt = $existing && ! $historyLoaded ? Movement::query()->where('tenantId', $tenantId)->where('matterId', $matterId)->whereNull('instanceId')->where('source', 'AUTOMATIC')->max('occurredAt') : null;
            $known = $knownAt ? Carbon::parse($knownAt, 'UTC') : null;
            $fresh = AutomaticMovements::persistCourtMovements($tenantId, $matterId, $movements);
            $news = $historyLoaded ? $fresh : ($known ? self::freshSinceKnown($fresh, $known) : []);
            if ($existing && $news !== []) {
                usort($news, static fn ($a, $b) => Carbon::parse($b['occurredAt'])->getTimestampMs() <=> Carbon::parse($a['occurredAt'])->getTimestampMs());
                $notice = ['matter' => $existing, 'count' => count($news), 'body' => self::movementNoticeBody($news), 'movementIds' => array_column($news, 'id')];
            }
            // A importação completa já é a carga histórica. A próxima coleta pode avisar só as novidades.
            $provisional = (bool) array_filter($movements, static fn ($m) => Js::truthy($m['provisional'] ?? null));
            if ($monitoring && ! $movementsPending && ! $provisional) {
                MonitoringTarget::query()->where('tenantId', $tenantId)->where('matterId', $matterId)->whereNull('instanceId')->update(['initialized' => true]);
            }
            $next = $latestResults;
            unset($next[$resultIndex]['importError']);
            $next[$resultIndex]['importedMatterId'] = $matterId;
            $allImported = ! array_filter($next, static fn ($r) => ! Js::truthy($r['importedMatterId'] ?? null));
            $update = ['result' => JsonValue::encode($next), 'lastSyncAt' => Carbon::now()];
            if ($mon->autoImport) {
                $update['autoImportPending'] = self::isPending($latest->status) || self::hasOpen($next);
                self::importSettled($tenantId, $next, $update['autoImportPending']);
            }
            if ((! $mon->autoImport || ! in_array($latest->status, ['QUEUED', 'RUNNING', 'FAILED'], true)) && (count($results) === 1 || $allImported)) {
                $update += ['matterId' => $matterId, 'status' => 'LINKED'];
                if (count($results) === 1 && ! $mon->autoImport) {
                    $update['cnjNumber'] = $item['cnjNumber'];
                }
            }
            LawsuitMonitor::query()->where('id', $mon->id)->where('tenantId', $tenantId)->update($update);

            return ['id' => $matterId, 'created' => ! $existing, 'movements' => count($fresh), 'movementsPending' => $movementsPending, 'monitoring' => $monitoring];
        });
        // Depois do commit: a outbox de e-mail não aceita o papel da pessoa. Repetir não duplica.
        if ($notice) {
            $this->notifyMovements($tenantId, $notice);
        }
        if ($matter['created']) {
            try {
                PublicationLink::linkPublicationsToMatters($tenantId);
            } catch (Throwable $e) {
                Log::warning('Vínculo de publicações: '.$e->getMessage());
            }
        }
        $this->audit->log(['action' => 'lawsuitMonitor.import', 'entity' => 'LawsuitMonitor', 'entityId' => $mon->id, 'after' => $matter]);

        return $matter;
    }

    private function createImportedMatter(string $tenantId, string $userId, array $item, ?Court $resultCourt, ?Carbon $lastAt): string
    {
        $parties = $item['parties'] ?? [];
        $poles = array_map(static fn ($p) => ['name' => $p['name'], 'pole' => ($p['pole'] ?? null) === 'THIRD' ? null : ($p['pole'] ?? null)], $parties);
        $notes = array_map(static fn ($p) => $p['name'].' ('.($p['role'] ?? '').')', $parties);
        $matter = Matter::query()->create([
            'tenantId' => $tenantId,
            'type' => 'LAWSUIT',
            'title' => array_key_exists('title', $item) && $item['title'] !== null ? Matters::formatMatterTitle($poles, $item['title']) : Matters::formatMatterTitle($poles),
            'instance' => $item['instance'] ?? 'FIRST',
            'cnjNumber' => $item['cnjNumber'],
            'courtId' => $resultCourt?->id,
            // Juízo no formato do app, num campo só, com a competência pela classe processual.
            'courtDivision' => CourtNames::normalizeMatter([$item['courtBranch'] ?? null, $item['courtForum'] ?? null], [
                'actionType' => $item['actionType'] ?? null,
                'cnjNumber' => $item['cnjNumber'],
                'courtCode' => $resultCourt?->code ?? ($item['courtCode'] ?? null),
                'instance' => $item['instance'] ?? null,
            ]),
            'actionType' => $item['actionType'] ?? null,
            'subject' => $item['subject'] ?? null,
            'claimValue' => Js::truthy($item['claimValue'] ?? null) ? $item['claimValue'] : null,
            'distributedAt' => Js::truthy($item['distributedAt'] ?? null) ? Carbon::parse($item['distributedAt'].'T00:00:00Z')->utc() : null,
            'notes' => $parties !== [] ? 'Partes informadas pelo tribunal: '.implode('; ', $notes) : null,
            'responsibleId' => $userId,
            'createdById' => $userId,
            'isMonitored' => false,
            'monitorStatus' => null,
            'lastMovementAt' => $lastAt,
        ]);
        foreach ($parties as $party) {
            $name = Js::trim($party['name']);
            if ($name === '') {
                continue;
            }
            $contact = Contact::query()->where('tenantId', $tenantId)->where('name', 'ilike', Db::likeEscape($name))->whereNull('deletedAt')->orderBy('id')->first()
                ?? Contact::query()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $userId]);
            $ofOffice = static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId);
            $pole = ($party['pole'] ?? null) === 'THIRD' ? null : ($party['pole'] ?? null);
            $role = Js::truthy($party['role'] ?? null) ? StakeholderRole::query()->where('name', 'ilike', Db::likeEscape($party['role']))->where($ofOffice)->first() : null;
            if (! $role || Matters::matterPartyPole($role->name) !== $pole) {
                $roleName = ($party['pole'] ?? null) === 'ACTIVE' ? 'Autor' : (($party['pole'] ?? null) === 'PASSIVE' ? 'Réu' : 'Terceiro interessado');
                $role = StakeholderRole::query()->where('name', 'ilike', Db::likeEscape($roleName))->where($ofOffice)->orderBy('tenantId')->first()
                    // O terceiro interessado não faz parte dos papéis padrão: o escritório recebe o seu na primeira importação.
                    ?? (($party['pole'] ?? null) === 'THIRD' ? StakeholderRole::query()->create(['tenantId' => $tenantId, 'name' => $roleName]) : null);
            }
            $sidePole = in_array($party['pole'] ?? null, ['ACTIVE', 'PASSIVE', 'THIRD'], true) ? $party['pole'] : null;
            MatterParty::query()->create(['tenantId' => $tenantId, 'matterId' => $matter->id, 'contactId' => $contact->id, 'roleId' => $role?->id, 'pole' => $sidePole]);
        }

        return $matter->id;
    }

    public function enqueueImportBatch(string $id, array $b): array
    {
        $mon = LawsuitMonitor::query()->where('id', $id)->first();
        if (! $mon) {
            throw Errors::notFound('Busca não encontrada.');
        }
        if ($mon->pausedAt) {
            throw Errors::conflict('SEARCH_PAUSED', 'Retome a busca antes de importar os resultados.');
        }
        if (self::isPending($mon->status)) {
            throw Errors::conflict('SEARCH_PENDING', 'A busca ainda está em andamento.');
        }
        $results = CourtLink::monitorResults($mon->result);
        $exclude = array_flip($b['exclude']);
        $source = $b['all'] ? array_keys($results) : array_values(array_unique($b['resultIndexes']));
        $indexes = array_values(array_filter($source, static fn ($index) => isset($results[$index]) && ! Js::truthy($results[$index]['importedMatterId'] ?? null) && ! isset($exclude[$index])));
        if ($indexes === []) {
            throw Errors::rule('MONITOR_NOTHING_TO_IMPORT', 'Os processos selecionados já foram importados.');
        }
        $c = Ctx::get();
        $data = ['id' => $id, 'indexes' => $indexes, 'monitor' => $b['monitor'], 'attempt' => $mon->searchAttempt];
        if ($c->impersonatedBy) {
            $data['impersonationSessionId'] = $c->sessionId;
        }
        $job = $this->jobs->enqueue(self::IMPORT_JOB, $data, ['attempts' => 1]);
        $this->audit->log(['action' => 'lawsuitMonitor.import.batch', 'entity' => 'LawsuitMonitor', 'entityId' => $id, 'after' => ['count' => count($indexes), 'jobId' => $job['id']]]);

        return ['jobId' => $job['id'], 'total' => count($indexes)];
    }

    public function jobImportBatch(array $data, JobHandle $job): mixed
    {
        return $this->matters->runAsJobUser($data, $job, fn () => $this->runImportBatch($data, $job));
    }

    private function runImportBatch(array $data, JobHandle $job): array
    {
        if (! FeatureAccess::enabled('lawsuitSearch', Ctx::tenantId())) {
            return ['skipped' => true];
        }

        $id = (string) ($data['id'] ?? '');
        $indexes = is_array($data['indexes'] ?? null) ? array_values(array_filter($data['indexes'], is_int(...))) : [];
        $total = count($indexes);
        $mon = LawsuitMonitor::query()->where('id', $id)->first();
        if (! $mon || $mon->pausedAt || $mon->searchAttempt !== ($data['attempt'] ?? 0)) {
            return ['total' => $total, 'done' => 0, 'failed' => 0, 'errors' => [], 'interrupted' => true];
        }
        $results = CourtLink::monitorResults($mon->result);
        $done = 0;
        $pendingMovements = 0;
        $unmonitored = 0;
        $errors = [];
        $monitorOn = ($data['monitor'] ?? false) === true;
        foreach ($indexes as $n => $index) {
            try {
                $this->assertSearchActive($id, $mon->searchAttempt);
                $imported = $this->importResult($id, $index, $monitorOn, false, $mon->searchAttempt);
                $done++;
                if ($imported['movementsPending']) {
                    $pendingMovements++;
                }
                if (($monitorOn || Schemas::lawsuitSearchMonitorsOnImport($mon->mode)) && ! $imported['monitoring']) {
                    $unmonitored++;
                }
            } catch (Throwable $error) {
                if (! $this->searchIsActive($id, $mon->searchAttempt)) {
                    return ['total' => $total, 'done' => $done, 'failed' => count($errors), 'errors' => $errors, 'pendingMovements' => $pendingMovements, 'unmonitored' => $unmonitored, 'interrupted' => true];
                }
                if ($error instanceof AppError && $error->errorCode === 'MONITOR_ALREADY_IMPORTED') {
                    $done++;
                } else {
                    $entry = ['id' => (string) $index, 'message' => $error instanceof AppError ? $error->getMessage() : 'Não foi possível importar o processo.'];
                    if (isset($results[$index])) {
                        $entry['title'] = Validators::formatCnj($results[$index]['cnjNumber']);
                    }
                    $errors[] = $entry;
                }
            }
            try {
                $job->updateProgress((int) floor(($n + 1) / $total * 100 + 0.5));
            } catch (Throwable) {
                // progresso é opcional
            }
        }
        $final = ['total' => $total, 'done' => $done, 'failed' => count($errors), 'errors' => $errors, 'pendingMovements' => $pendingMovements, 'unmonitored' => $unmonitored];
        if (! $this->searchIsActive($id, $mon->searchAttempt)) {
            return [...$final, 'interrupted' => true];
        }
        $body = "$done de $total processo(s) importado(s)".($errors ? '; '.count($errors).' não puderam ser importados' : '').($unmonitored ? "; $unmonitored sem monitoramento por falta de vagas" : '').'.';
        try {
            $this->alerts->notify(Ctx::userId(), ['tenantId' => $mon->tenantId, 'category' => 'LAWSUIT', 'title' => 'Importação em lote concluída', 'body' => $body, 'link' => Schemas::lawsuitSearchResultsPath($mon->id, $mon->mode)]);
        } catch (Throwable) {
            Log::warning("Não foi possível notificar a importação em lote da busca $id.");
        }

        return $final;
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

    /** Rodada operacional durável. Não reativa suspensos nem invalida uma coleta em andamento. */
    public function requestMonitoringRound(?string $tenantId = null, bool $apply = false): array
    {
        $now = Carbon::now();
        $resetAt = MonitoringSchedule::nextDayStart($now);
        $activeIds = [];
        foreach ($this->jobs->records('active') as $job) {
            if (($job['name'] ?? null) === 'monitors.collect') {
                $activeIds[$job['data']['id']] = true;
            }
        }
        $tenants = Tenant::admin()->when($tenantId, static fn ($q) => $q->where('id', $tenantId))->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->get(['id', 'status', 'trialEndsAt']);
        $result = ['offices' => 0, 'candidates' => 0, 'scheduled' => 0, 'quotaDeferred' => 0, 'alreadyPending' => 0, 'inFlight' => 0, 'queued' => 0, 'quotaResetsAt' => $resetAt->format('Y-m-d\TH:i:s.v\Z')];
        foreach ($tenants as $tenant) {
            if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lte($now)) {
                continue;
            }
            Ctx::runAsTenant($tenant->id, function () use ($tenant, $apply, $now, $resetAt, $activeIds, &$result) {
                if ($apply) {
                    if (! FeatureAccess::enabled('lawsuitSearch', $tenant->id)) {
                        return;
                    }
                    $this->limits->monitoringQuota($tenant->id);
                }
                $rows = ProcessMonitoring::query()->where('requested', true)->where('suspended', false)->get();
                if ($rows->isEmpty()) {
                    return;
                }
                $result['offices']++;
                $ready = [];
                $deferred = [];
                foreach ($rows as $row) {
                    if (isset($activeIds[$row->id])) {
                        $result['inFlight']++;

                        continue;
                    }
                    if (Js::truthy($row->lastError) && in_array($row->lastError, MonitoringSchedule::MONITORING_DAILY_DEFERRAL_MESSAGES, true) && $row->lastAttemptAt && MonitoringSchedule::dateKeyInTimezone($row->lastAttemptAt) === MonitoringSchedule::dateKeyInTimezone($now)) {
                        $deferred[] = $row->id;

                        continue;
                    }
                    if ($row->signalAt && (! $row->lastCompleteAt || $row->signalAt->gt($row->lastCompleteAt)) && $row->nextAttemptAt->lte($now)) {
                        $result['alreadyPending']++;

                        continue;
                    }
                    $ready[] = $row->id;
                }
                $result['candidates'] += count($ready);
                $result['quotaDeferred'] += count($deferred);
                if (! $apply) {
                    return;
                }
                Db::tx(function () use ($tenant, $ready, $deferred, $now, $resetAt, &$result) {
                    $this->advisoryLock($tenant->id.':monitoring-quota');
                    // Não incrementa a geração: um worker que ganhou a corrida continua autorizado a finalizar.
                    $scheduled = $ready !== [] ? ProcessMonitoring::query()->where('tenantId', $tenant->id)->whereIn('id', $ready)->where('requested', true)->where('suspended', false)->update(['signalAt' => $now, 'nextAttemptAt' => $now]) : 0;
                    if ($deferred !== []) {
                        ProcessMonitoring::query()->where('tenantId', $tenant->id)->whereIn('id', $deferred)->where('requested', true)->where('suspended', false)->whereIn('lastError', MonitoringSchedule::MONITORING_DAILY_DEFERRAL_MESSAGES)->where('nextAttemptAt', '<', $resetAt)
                            ->update(['signalAt' => $now, 'nextAttemptAt' => $resetAt]);
                    }
                    $result['scheduled'] += $scheduled;
                    $this->audit->log(['action' => 'monitoring.round.request', 'entity' => 'Tenant', 'entityId' => $tenant->id, 'after' => ['scheduled' => $scheduled, 'quotaDeferred' => count($deferred), 'quotaResetsAt' => $resetAt->format('Y-m-d\TH:i:s.v\Z')]], 'pgsql');
                });
                $result['queued'] += $this->syncAll($tenant->id)['monitors'];
            });
        }

        return $result;
    }

    public function cronSync(): array
    {
        return $this->syncAll();
    }

    /** Uma coleta por CNJ e escritório, independente do histórico de pesquisas. */
    public function syncAll(?string $tenantFilter = null): array
    {
        $offices = ProcessMonitoring::admin()->where('requested', true)->when($tenantFilter, static fn ($q) => $q->where('tenantId', $tenantFilter))->distinct()->pluck('tenantId')->all();
        $tenants = Tenant::admin()->whereIn('id', $offices)->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->get(['id', 'status', 'trialEndsAt']);
        $batches = [];
        $monitors = 0;
        foreach ($tenants as $tenant) {
            if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt(Carbon::now())) {
                continue;
            }
            try {
                Ctx::runAsTenant($tenant->id, function () use ($tenant, &$batches) {
                    if (! FeatureAccess::enabled('lawsuitSearch', $tenant->id)) {
                        return;
                    }
                    $this->limits->monitoringQuota($tenant->id);
                    // Fila justa: quem vem falhando (erro que não é adiamento, ou ativo há mais de um dia sem nunca
                    // concluir) entra depois dos saudáveis, para não gastar primeiro a cota do dia da carteira.
                    $deferrals = implode(',', array_map(static fn ($m) => Database::getPdo()->quote($m), MonitoringSchedule::MONITORING_DEFERRAL_MESSAGES));
                    $rows = ProcessMonitoring::query()->where('requested', true)->where('suspended', false)->where('nextAttemptAt', '<=', Carbon::now())
                        ->orderByRaw("CASE WHEN (\"lastError\" IS NOT NULL AND \"lastError\" NOT IN ($deferrals)) OR (\"lastCompleteAt\" IS NULL AND \"enabledAt\" < now() - interval '1 day') THEN 1 ELSE 0 END")
                        ->orderBy('nextAttemptAt')->orderBy('id')->limit(100)->pluck('id')->all();
                    $batches[] = ['tenantId' => $tenant->id, 'ids' => $rows];
                });
            } catch (Throwable) {
                Log::warning("Agendamento do escritório {$tenant->id} falhou; será retomado na próxima rodada.");
            }
        }
        // Intercala escritórios para uma carteira grande não ocupar sozinha toda a fila.
        for ($index = 0; $index < 100; $index++) {
            foreach ($batches as $batch) {
                $id = $batch['ids'][$index] ?? null;
                if ($id === null) {
                    continue;
                }
                Ctx::runAsTenant($batch['tenantId'], function () use ($id, &$monitors) {
                    // Identidade por vínculo: sinais e crons concorrentes não criam outra coleta ativa.
                    $this->jobs->enqueue('monitors.collect', ['id' => $id], ['jobId' => "monitor-collect-$id", 'attempts' => 1, 'removeOnComplete' => true, 'removeOnFail' => true]);
                    $monitors++;
                });
            }
        }

        return ['monitors' => $monitors, 'movementsAdded' => 0];
    }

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
                $routes[$key] ??= (object) ['courtCode' => $courtCode, 'grade' => $grade, 'targets' => [], 'moves' => [], 'snapshot' => null, 'snapshotCourtId' => null];
                $routes[$key]->targets[] = $link;
            }
            if ($routes === []) {
                throw new \RuntimeException('Monitoramento sem destino elegível.');
            }
            $byTarget = [];
            foreach ($routes as $route) {
                $initial = ! $row->initialized || (bool) array_filter($route->targets, static fn ($target) => ! $target->initialized);
                $options = ['automatic' => true];
                if ($route->grade !== null) {
                    $options['grade'] = $route->grade;
                }
                if ($initial) {
                    $options['onSnapshot'] = static function (array $value) use ($route) {
                        $route->snapshot = $value;
                    };
                }
                $route->moves = $this->court->fetchMovements($row->cnjNumber, $route->courtCode, $initial ? null : $row->lastCompleteAt, $options);
                if ($route->snapshot) {
                    $route->snapshotCourtId = CourtLink::resolveResultCourt($route->snapshot['courtCode'] ?? null, null)?->id;
                }
                foreach ($route->targets as $target) {
                    $byTarget[$target->id] = $route;
                }
            }
            // OutboundMessage é restrito ao papel administrativo: alerta, e-mail e watermark no mesmo commit.
            $movementsAdded = Db::adminTx(function () use ($row, $tenantId, $generation, $routes, $byTarget, $startedAt, &$afterCommit, &$outcome) {
                $this->advisoryLock($tenantId.':monitoring-quota', 'admin');
                // A lista diária não usa o lock de cota; o lock da linha impede perder sinais recebidos entre a leitura e o watermark.
                $this->lockRow('ProcessMonitoring', $row->id, $tenantId, 'admin');
                $current = ProcessMonitoring::admin()->where('id', $row->id)->where('tenantId', $tenantId)->where('requested', true)->where('suspended', false)->where('generation', $generation)->first();
                $office = Tenant::admin()->where('id', $tenantId)->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->first();
                if (! $current || ! self::usableOffice($office)) {
                    return 0;
                }
                $targets = MonitoringTarget::admin()->where('tenantId', $tenantId)->where('monitoringId', $row->id)->orderBy('matterId')->get();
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
                    $targetProvisional = $isProvisional($route->moves);
                    $matter = Matter::admin()->where('id', $target->matterId)->where('tenantId', $tenantId)->whereNull('deletedAt')->where('status', 'ACTIVE')->first();
                    if (! $matter) {
                        continue;
                    }
                    // Só o que é anterior ao último andamento conhecido é carga histórica.
                    $knownQuery = Movement::admin()->where('tenantId', $tenantId)->where('matterId', $matter->id)->where('source', 'AUTOMATIC');
                    $target->instanceId ? $knownQuery->where('instanceId', $target->instanceId) : $knownQuery->whereNull('instanceId');
                    $knownAt = $target->initialized ? null : $knownQuery->max('occurredAt');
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
                        if (! $matter->distributedAt && Js::truthy($snapshot['distributedAt'] ?? null)) {
                            $update['distributedAt'] = Carbon::parse($snapshot['distributedAt'].'T00:00:00Z')->utc();
                        }
                        Matter::admin()->where('id', $matter->id)->where('tenantId', $tenantId)->update($update);
                    }
                    $news = $target->initialized ? $fresh : ($known ? self::freshSinceKnown($fresh, $known) : []);
                    if ($news !== []) {
                        $notices[$matter->id] ??= ['matter' => $matter, 'fresh' => []];
                        array_push($notices[$matter->id]['fresh'], ...$news);
                    }
                }
                // Alerta, e-mail e watermark no mesmo commit. A carga histórica não gera avisos.
                foreach ($notices as $notice) {
                    $fresh = $notice['fresh'];
                    usort($fresh, static fn ($a, $b) => Carbon::parse($b['occurredAt'])->getTimestampMs() <=> Carbon::parse($a['occurredAt'])->getTimestampMs());
                    $this->notifyMovementsInTransaction($tenantId, ['matter' => $notice['matter'], 'count' => count($fresh), 'body' => self::movementNoticeBody($fresh), 'movementIds' => array_column($fresh, 'id')], $afterCommit);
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
                $this->disableSealedMonitoring($row->id, $tenantId);

                return ['monitors' => 1, 'movementsAdded' => 0, 'outcome' => 'SEALED_DISABLED'];
            }
            $sourceCode = $error instanceof AppError && is_string($error->details['code'] ?? null) ? '/'.$error->details['code'] : '';
            $retryAt = MonitoringSchedule::monitoringRetryAt($error);
            $deferred = MonitoringSchedule::isMonitoringDeferral($error);
            if (! $deferred) {
                $retryAt = MonitoringSchedule::failureStreakRetryAt($retryAt, $row->lastError, $row->lastCompleteAt, $row->enabledAt);
            }
            Log::warning("Coleta {$row->id} do escritório $tenantId ".($deferred ? 'adiada' : 'falhou').' ('.($error instanceof AppError ? $error->errorCode : 'INTERNAL')."$sourceCode); nova tentativa em ".$retryAt->toISOString().'.');
            Db::tx(function () use ($row, $tenantId, $generation, $error, $retryAt, $startedAt, $deferred) {
                $this->advisoryLock($tenantId.':monitoring-quota');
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

    /**
     * Desliga o monitoramento dos processos (e instâncias) ligados a esta coleta, como o "desvincular" do
     * processo, marca o segredo de justiça e avisa o responsável. Quem tiver acesso religa no processo.
     */
    private function disableSealedMonitoring(string $monitoringId, string $tenantId): void
    {
        $matters = [];
        Db::tx(function () use ($monitoringId, $tenantId, &$matters) {
            $targets = MonitoringTarget::query()->where('tenantId', $tenantId)->where('monitoringId', $monitoringId)->get(['matterId', 'instanceId']);
            foreach ($targets as $target) {
                $this->limits->deactivateMonitoring($target->matterId, $target->instanceId);
                if ($target->instanceId) {
                    MatterInstance::query()->where('tenantId', $tenantId)->where('id', $target->instanceId)->update(['isMonitored' => false]);

                    continue;
                }
                Matter::query()->where('id', $target->matterId)->where('tenantId', $tenantId)
                    ->update(['isMonitored' => false, 'monitorStatus' => null, 'judicialSecrecy' => true, 'version' => Database::raw('"version" + 1')]);
                $matters[$target->matterId] = true;
            }
            $this->limits->reconcileMonitoring($tenantId);
            $this->audit->log(['action' => 'monitoring.sealed_disabled', 'entity' => 'ProcessMonitoring', 'entityId' => $monitoringId, 'after' => ['matterIds' => array_keys($matters)]], 'pgsql');
        });
        Log::info("Coleta $monitoringId do escritório $tenantId desligada: processo em segredo de justiça.");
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
                    'title' => 'Monitoramento desligado: processo em segredo de justiça',
                    'body' => trim(($matter->title ?: '').' '.($matter->cnjNumber ? "({$matter->cnjNumber})" : '')).'. As consultas públicas não mostram processos em segredo de justiça, então a busca automática foi desligada.',
                    'link' => "/app/matters/{$matter->id}",
                ]);
            } catch (Throwable) {
                // o aviso é opcional; o desligamento já foi gravado
            }
        }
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

    private function notifyMovements(string $tenantId, array $notice): int
    {
        try {
            return $this->alerts->notify($this->movementRecipients($tenantId, $notice['matter']), $this->movementNotice($tenantId, $notice));
        } catch (Throwable) {
            Log::warning("Não foi possível notificar os andamentos do processo {$notice['matter']->id}.");

            return 0;
        }
    }

    /** Dentro de `Db::adminTx`: uma falha desfaz a coleta inteira. */
    private function notifyMovementsInTransaction(string $tenantId, array $notice, array &$afterCommit): int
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

    /** Responsável e, conforme "Alertas › Andamentos" no perfil, envolvidos e todos os processos públicos. */
    private function movementRecipients(string $tenantId, Matter $matter): array
    {
        // Usuário responsável ou, quando o processo é de uma equipe, os membros dela.
        $recipients = Js::truthy($matter->responsibleId)
            ? [$matter->responsibleId => true]
            : array_fill_keys(TeamMember::admin()->where('tenantId', $tenantId)->where('teamId', $matter->responsibleTeamId)->pluck('userId')->all(), true);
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

    public function rerunOab(): array
    {
        // Releitura opcional da OAB, configurada em API Buscas.
        if (! $this->searchApi->weeklyOabRerun()) {
            return ['searches' => 0, 'added' => 0];
        }
        // As lidas há mais tempo primeiro (as que falharam não avançam `lastSyncAt`): acima do teto, nenhuma fica sempre de fora.
        $rows = LawsuitMonitor::admin()->where('mode', 'OAB_BATCH')->whereNull('pausedAt')->whereIn('status', ['FOUND', 'NOT_FOUND', 'LINKED'])
            ->orderByRaw('"lastSyncAt" ASC NULLS FIRST')->orderBy('id')->limit(5000)->get();
        $added = 0;
        foreach ($rows as $row) {
            if (! Js::truthy($row->oabNumber) || ! Js::truthy($row->oabUf) || ! Js::truthy($row->createdById)) {
                continue;
            }
            $now = Carbon::now();
            $active = Membership::admin()->where('tenantId', $row->tenantId)->where('userId', $row->createdById)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
                ->whereHas('user', static fn ($u) => $u->where('isActive', true))
                ->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt')->where(static fn ($w) => $w->where('status', 'ACTIVE')->orWhere(static fn ($x) => $x->where('status', 'TRIAL')->where(static fn ($e) => $e->whereNull('trialEndsAt')->orWhere('trialEndsAt', '>', $now)))))
                ->first();
            // Sem a busca de processos no plano, a releitura não consulta a fonte nem avisa (como as demais rotinas).
            if (! $active || ! FeatureAccess::enabled('lawsuitSearch', $row->tenantId)) {
                continue;
            }
            $discovered = [];
            try {
                $discovered = Ctx::runAsTenant($row->tenantId, function () use ($row) {
                    $court = Js::truthy($row->courtId) ? Court::admin()->find($row->courtId) : null;
                    $startedAt = Carbon::now();
                    $fresh = $this->court->searchByOab($row->oabNumber, $row->oabUf, $court?->code, $row->lastSyncAt, [
                        'idempotencyKey' => "orvya:rerun:{$row->id}:{$row->searchAttempt}", 'assertActive' => $this->activeCheck($row->id, $row->searchAttempt),
                    ]);

                    // Relê sob bloqueio: importações concluídas durante a consulta não podem perder o vínculo gravado.
                    return Db::tx(function () use ($row, $fresh, $startedAt) {
                        $this->lockRow('LawsuitMonitor', $row->id, $row->tenantId);
                        $current = LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $row->tenantId)->first();
                        if (! $current || $current->pausedAt || $current->searchAttempt !== $row->searchAttempt) {
                            return [];
                        }
                        $previous = CourtLink::monitorResults($current->result);
                        $known = array_column($previous, 'cnjNumber');
                        $new = array_values(array_filter($fresh, static fn ($item) => ! in_array($item['cnjNumber'], $known, true)));
                        // A releitura concluída apaga o aviso da falha anterior.
                        $cleared = $current->errorCode === self::OAB_RERUN_FAILED ? ['errorCode' => null, 'errorMessage' => null] : [];
                        LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $row->tenantId)->update(($new !== []
                            ? ['result' => JsonValue::encode([...$previous, ...$new]), 'status' => 'FOUND', 'lastSyncAt' => $startedAt]
                            : ['lastSyncAt' => $startedAt]) + $cleared);

                        return $new;
                    });
                });
            } catch (Throwable $error) {
                Log::warning("Falha na releitura OAB {$row->id}: ".$error::class);
                $this->markOabRerunFailure($row);

                continue;
            }
            if ($discovered === []) {
                continue;
            }
            $added += count($discovered);
            // Os resultados já estão gravados: uma falha no aviso não vira falha da releitura.
            try {
                Ctx::runAsTenant($row->tenantId, function () use ($row, $discovered) {
                    $this->alerts->notify($row->createdById, ['tenantId' => $row->tenantId, 'category' => 'MOVEMENT', 'prefKey' => 'movements', 'title' => count($discovered).' novo(s) processo(s) encontrado(s) pela OAB', 'link' => Schemas::lawsuitSearchResultsPath($row->id, $row->mode)]);
                    $this->audit->log(['action' => 'lawsuitMonitor.oab.rerun', 'entity' => 'LawsuitMonitor', 'entityId' => $row->id, 'after' => ['added' => count($discovered)]]);
                });
            } catch (Throwable $error) {
                Log::warning("Aviso da releitura OAB {$row->id} não entregue: ".$error::class);
            }
        }

        return ['searches' => $rows->count(), 'added' => $added];
    }

    /**
     * Falha da fonte na releitura semanal: fica visível na busca (o resultado e a situação não mudam) e `lastSyncAt` não
     * avança, então a próxima releitura procura de novo o mesmo período, sem perder processos.
     */
    private function markOabRerunFailure(LawsuitMonitor $row): void
    {
        try {
            Ctx::runAsTenant($row->tenantId, fn () => LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $row->tenantId)
                ->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->whereIn('status', ['FOUND', 'NOT_FOUND', 'LINKED'])
                ->update(['errorCode' => self::OAB_RERUN_FAILED, 'errorMessage' => self::OAB_RERUN_FAILURE]));
        } catch (Throwable $error) {
            Log::warning("Falha da releitura OAB {$row->id} não registrada: ".$error::class);
        }
    }
}
