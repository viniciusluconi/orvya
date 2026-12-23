<?php

namespace App\Modules\Monitors\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\CourtNames;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\StakeholderRole;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Contacts\PartyDocuments;
use App\Modules\Marketing\MarketingEvents;
use App\Modules\Matters\AutomaticMovements;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtLink;
use App\Modules\Matters\MattersService;
use App\Modules\Monitors\Monitoring\MovementAlerts;
use App\Modules\Monitors\MonitorLocks;
use App\Modules\Monitors\Schemas;
use App\Modules\Monitors\SearchAttempt;
use App\Modules\Publications\PublicationLink;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Importação de um resultado da busca como processo do escritório: cadastra (ou reaproveita) o processo, grava as
 * partes, carrega os andamentos e, quando pedido, liga o monitoramento. Também o lote (job `monitors.import`).
 */
class ResultImports
{
    public const IMPORT_JOB = 'monitors.import';

    private const MOVEMENTS_RETRY_LATER = ['SEARCH_SOURCE_UNAVAILABLE', 'RATE_LIMITED', 'UPSTREAM_ERROR', 'SEARCH_NOT_CONFIGURED', 'JUSBR_QUOTA', 'COURT_CAPACITY', 'SEARCH_SEALED', 'PROCESS_DAILY_LIMIT'];

    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private AlertsService $alerts,
        private JobsService $jobs,
        private CourtDataProvider $court,
        private MattersService $matters,
        private MovementAlerts $movements,
        private MonitorLocks $locks,
        private SearchAttempt $attempt,
    ) {}

    public function importResult(string $id, int $resultIndex, bool $monitor = false, bool $automatic = false, ?int $expectedAttempt = null, bool $skipMonitoring = false): array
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
        if (SearchAttempt::isPending($mon->status) && ! ($automatic && $mon->autoImport)) {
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
                $movements = array_map(static fn ($movement) => [...$movement, 'source' => $movement['source'] ?? $source, 'provisional' => true], $item['movements'] ?? []);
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

        $monitorRequested = ! $skipMonitoring && ($monitor || Schemas::lawsuitSearchMonitorsOnImport($mon->mode));
        // A busca de boas-vindas liga o monitoramento dos processos que ela cadastra, enquanto houver vaga no plano.
        // Um processo já cadastrado fica como o escritório o deixou, e um CNJ inválido entra sem monitoramento.
        $monitorCreated = $automatic && $mon->autoImport && Validators::isValidCnj($item['cnjNumber']);
        $notice = null;
        $matter = Db::tx(function () use ($tenantId, $userId, $mon, $item, $resultIndex, $results, $resultCourt, $movements, $movementsPending, $lastAt, $monitorRequested, $monitorCreated, &$notice, &$existing, $visibility) {
            // A cota vem antes do bloqueio da importação, na mesma ordem das demais ativações.
            if ($monitorRequested || $monitorCreated) {
                $this->limits->reconcileMonitoring($tenantId);
            }
            $this->locks->advisoryLock($tenantId.':import:'.$item['cnjNumber']);
            // O JSON de resultados é regravado inteiro: importações de outros itens da mesma busca esperam esta.
            $this->locks->lockRow('LawsuitMonitor', $mon->id, $tenantId);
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
                if ($resultCourt && $resultCourt->id !== $existing->courtId) {
                    Matter::query()->where('id', $existing->id)->where('tenantId', $tenantId)->update(['courtId' => $resultCourt->id]);
                    $this->audit->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $existing->id, 'before' => ['courtId' => $existing->courtId], 'after' => ['courtId' => $resultCourt->id], 'source' => 'IMPORT'], 'pgsql');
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
            $stored = Movement::query()->where('tenantId', $tenantId)->where('matterId', $matterId)->whereNull('instanceId')->where('source', 'AUTOMATIC');
            $knownAt = $existing && ! $historyLoaded ? $stored->max('occurredAt') : null;
            $firstAt = $historyLoaded ? $stored->min('occurredAt') : null;
            $known = $knownAt ? Carbon::parse($knownAt, 'UTC') : null;
            $fresh = AutomaticMovements::persistCourtMovements($tenantId, $matterId, $movements);
            $news = $historyLoaded ? MovementAlerts::freshSinceFirst($fresh, $firstAt) : ($known ? MovementAlerts::freshSinceKnown($fresh, $known) : []);
            if ($existing && $news !== []) {
                usort($news, static fn ($a, $b) => Carbon::parse($b['occurredAt'])->getTimestampMs() <=> Carbon::parse($a['occurredAt'])->getTimestampMs());
                $notice = ['matter' => $existing, 'count' => count($news), 'body' => MovementAlerts::movementNoticeBody($news), 'movementIds' => array_column($news, 'id')];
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
            // Na busca por OAB, `lastSyncAt` é de onde parte a próxima releitura: só a leitura da fonte o avança.
            $update = ['result' => JsonValue::encode($next)] + ($mon->mode === 'OAB_BATCH' ? [] : ['lastSyncAt' => Carbon::now()]);
            if ($mon->autoImport) {
                $update['autoImportPending'] = SearchAttempt::isPending($latest->status) || AutoImport::hasOpen($next);
                AutoImport::importSettled($tenantId, $next, $update['autoImportPending']);
            } else {
                // Importação por Buscar processos também é o marco "processos importados" do funil (só a primeira vale).
                MarketingEvents::imported($tenantId, count(array_filter($next, static fn ($r) => Js::truthy($r['importedMatterId'] ?? null))));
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
            $this->movements->notifyMovements($tenantId, $notice);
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
            // Com o CPF/CNPJ do tribunal (Projudi e eproc do TJPR com a conta): o contato que já tem o documento; senão
            // o de mesmo nome, que recebe o documento se não tiver nenhum (com outro documento, é homônimo: contato novo).
            $document = PartyDocuments::of($party);
            $contact = $document ? PartyDocuments::contactWith($tenantId, $document) : null;
            if (! $contact) {
                $named = Contact::query()->where('tenantId', $tenantId)->where('name', 'ilike', Db::likeEscape($name))->whereNull('deletedAt')->orderBy('id')->first();
                if ($named && $document) {
                    $documents = is_array($named->documents) ? $named->documents : [];
                    if (Js::truthy($documents['cpf'] ?? null) || Js::truthy($documents['cnpj'] ?? null)) {
                        $named = null;
                    } else {
                        PartyDocuments::fill($named, $document);
                    }
                }
                $contact = $named ?? Contact::query()->create([
                    'tenantId' => $tenantId,
                    'kind' => $document && $document[0] === 'cnpj' ? 'COMPANY' : 'PERSON',
                    'name' => $name,
                    ...($document ? ['documents' => [$document[0] => $document[1]]] : []),
                    'createdById' => $userId,
                ]);
            }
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
        if (SearchAttempt::isPending($mon->status)) {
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
        $data = ['id' => $id, 'indexes' => $indexes, 'monitor' => $b['monitor'], 'skipMonitoring' => $b['skipMonitoring'] ?? false, 'attempt' => $mon->searchAttempt];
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
        $skipMonitoring = ($data['skipMonitoring'] ?? false) === true;
        $monitorOn = ! $skipMonitoring && (($data['monitor'] ?? false) === true || Schemas::lawsuitSearchMonitorsOnImport($mon->mode));
        foreach ($indexes as $n => $index) {
            try {
                $this->attempt->assertSearchActive($id, $mon->searchAttempt);
                $imported = $this->importResult($id, $index, $monitorOn, false, $mon->searchAttempt, $skipMonitoring);
                $done++;
                if ($imported['movementsPending']) {
                    $pendingMovements++;
                }
                if ($monitorOn && ! $imported['monitoring']) {
                    $unmonitored++;
                }
            } catch (Throwable $error) {
                if (! $this->attempt->searchIsActive($id, $mon->searchAttempt)) {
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
        if (! $this->attempt->searchIsActive($id, $mon->searchAttempt)) {
            return [...$final, 'interrupted' => true];
        }
        $body = "$done de $total ".($total === 1 ? 'processo importado' : 'processos importados').($errors ? '; '.count($errors).(count($errors) === 1 ? ' não pôde ser importado' : ' não puderam ser importados') : '').($unmonitored ? "; $unmonitored sem monitoramento por falta de vagas" : '').'.';
        try {
            $this->alerts->notify(Ctx::userId(), ['tenantId' => $mon->tenantId, 'category' => 'LAWSUIT', 'title' => 'Importação em lote concluída', 'body' => $body, 'link' => Schemas::lawsuitSearchResultsPath($mon->id, $mon->mode)]);
        } catch (Throwable) {
            Log::warning("Não foi possível notificar a importação em lote da busca $id.");
        }

        return $final;
    }
}
