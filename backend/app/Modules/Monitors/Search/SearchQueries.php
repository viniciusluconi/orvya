<?php

namespace App\Modules\Monitors\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Shared\CourtCodes;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MonitoringTarget;
use App\Models\ProcessMonitoring;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtLink;
use App\Modules\Monitors\MonitoringSchedule;
use App\Modules\Monitors\Schemas;
use App\Modules\Monitors\SearchAttempt;
use App\Modules\SearchApi\SearchApiService;
use App\Modules\Tenants\PlanLimitsService;
use Throwable;

/**
 * Leitura da busca automática: a lista de buscas, a lista de vínculos de monitoramento que ela também serve, o detalhe
 * de uma busca, as vagas de monitoramento do plano e a situação da busca de boas-vindas. Só consulta: não grava nada.
 */
class SearchQueries
{
    private const RESULT_PAGE = 30;

    private const RESULT_PAGE_SIZES = [30, 60, 100];

    public function __construct(
        private PlanLimitsService $limits,
        private CourtDataProvider $court,
        private SearchApiService $searchApi,
    ) {}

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
        $instanceIds = collect($rows)->flatMap(static fn (ProcessMonitoring $row) => $row->targets->pluck('instanceId'))->filter()->all();
        $absent = $instanceIds !== [] ? MatterInstance::query()->whereIn('id', $instanceIds)->where('status', 'NOT_FOUND')->pluck('id')->flip() : collect();
        $page = Pagination::toPage($rows, $offset, $q['limit'], $total);
        $member = Ctx::member();

        return [...$page, 'items' => array_map(static function (ProcessMonitoring $row) use ($byId, $member, $absent) {
            $targets = $row->targets;
            // A instância que as consultas não mostram não deixa o vínculo esperando: é informada à parte.
            $notFound = $targets->filter(static fn ($item) => ! $item->initialized && $item->instanceId && $absent->has($item->instanceId));
            $matter = $byId[$targets[0]->matterId];
            $signaled = $row->signalAt && (! $row->lastCompleteAt || $row->signalAt->gt($row->lastCompleteAt));
            $queued = $signaled && (! $row->lastAttemptAt || $row->signalAt->gt($row->lastAttemptAt));
            $status = match (true) {
                (bool) $row->suspended => 'SUSPENDED',
                $queued => 'QUEUED',
                $signaled => 'RUNNING',
                Js::truthy($row->lastError) && ! MonitoringSchedule::isDeferralMessage($row->lastError) => 'FAILED',
                $row->initialized && $targets->diff($notFound)->every(static fn ($item) => $item->initialized) => 'LINKED',
                default => 'PENDING',
            };
            $cnjFormatted = Validators::formatCnj($row->cnjNumber);

            return [
                'id' => 'monitoring:'.$row->id,
                'mode' => 'LINK',
                'status' => $status === 'FAILED' ? 'FAILED' : ($queued || $status === 'PENDING' ? 'QUEUED' : ($status === 'RUNNING' ? 'RUNNING' : 'LINKED')),
                'monitoringStatus' => $status,
                'instancesNotFound' => $notFound->count(),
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
                $w->whereIn('status', SearchAttempt::PENDING);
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
            unset($fields['providerSearchId'], $fields['result'], $fields['parameters'], $fields['withoutParties']);
            $court = Js::truthy($row->courtId) ? ($courtBy[$row->courtId] ?? null) : null;
            $imported = static fn ($item) => Js::truthy($item['importedMatterId'] ?? null);
            $isCnj = Js::truthy($row->cnjNumber) && preg_match('/^\d{20}$/D', $row->cnjNumber);
            $hasMatter = Js::truthy($row->matterId) && isset($matterBy[$row->matterId]);

            return [
                ...$fields,
                'status' => $row->pausedAt ? 'PAUSED' : ($row->status === 'ACTIVE' ? 'LINKED' : $row->status),
                'canManage' => Permissions::canDeleteRecord($member, ['createdById' => $row->createdById ?? '']),
                'canPause' => ! $row->pausedAt && (SearchAttempt::isPending($row->status) || $row->autoImportPending),
                'canResume' => (bool) $row->pausedAt,
                'cnjFormatted' => $isCnj ? Validators::formatCnj($row->cnjNumber) : $row->cnjNumber,
                'court' => Js::truthy($row->courtId) ? ['id' => $row->courtId, 'code' => $court?->code, 'name' => $court?->name] : null,
                'sourceLabel' => $this->sourceLabel($row, $court),
                'matterId' => $hasMatter ? $row->matterId : null,
                'matterTitle' => $hasMatter ? $matterBy[$row->matterId] : null,
                'resultCount' => count($results),
                'importedCount' => count(array_filter($results, $imported)),
                'importFailedCount' => count(array_filter($results, static fn ($item) => Js::truthy($item['importError'] ?? null))),
                'importWaitingCount' => $row->autoImport ? count(array_filter($results, AutoImport::awaitsImport(...))) : 0,
                'importableCount' => count(array_filter($results, static fn ($item) => ! $imported($item))),
                'resultNextCursor' => $includeResults ? Pagination::toPage(array_slice($results, $resultOffset, $resultPage + 1), $resultOffset, $resultPage, count($results))['nextCursor'] : null,
                ...($includeResults ? ['withoutParties' => array_map(Validators::formatCnj(...), $row->withoutParties)] : []),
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

                    // O CPF/CNPJ das partes (`document`) fica no servidor: só vai para o contato na importação.
                    $parties = array_map(static fn ($party) => is_array($party) ? array_diff_key($party, ['document' => true]) : $party, is_array($item['parties'] ?? null) ? $item['parties'] : []);

                    return [...$item, 'parties' => $parties, 'courtCode' => CourtCodes::normalize(is_string($item['courtCode'] ?? null) ? $item['courtCode'] : null), 'courtBranch' => $court ?? '', 'courtForum' => '', 'resultIndex' => $resultOffset + $index, 'cnjFormatted' => Validators::formatCnj($item['cnjNumber']), 'importedMatterId' => $visible ? $mid : null, 'importedMatterTitle' => $visible ? $matterBy[$mid] : null];
                }, array_slice($results, $resultOffset, $resultPage), array_keys(array_slice($results, $resultOffset, $resultPage))) : [],
            ];
        }, $parsed)];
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
            'failed' => count(array_filter($results, static fn ($i) => Js::truthy($i['importError'] ?? null))), 'errorCode' => $row->errorCode, 'errorMessage' => $row->errorMessage,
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
}
