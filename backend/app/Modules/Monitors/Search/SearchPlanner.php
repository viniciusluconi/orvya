<?php

namespace App\Modules\Monitors\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\RequestIntent;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Modules\Monitors\Schemas;
use App\Modules\Monitors\SearchAttempt;
use App\Modules\SearchApi\ModalityParameters;
use App\Modules\SearchApi\SearchApiService;
use Illuminate\Support\Str;

/**
 * Criação de buscas: valida a modalidade e os seus parâmetros, transforma o pedido em uma ou mais buscas a gravar
 * (um lote por OAB abre uma por tribunal) e enfileira cada uma. A idempotência é a do `RequestIntent`.
 */
class SearchPlanner
{
    public function __construct(
        private AuditService $audit,
        private SearchApiService $searchApi,
        private SearchAttempt $attempt,
        private SearchQueries $queries,
    ) {}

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
            $this->attempt->enqueueSearch($row->id, $row->searchAttempt);
        }

        return [
            'items' => $created->map(static function ($row) {
                $data = $row->toArray();
                unset($data['providerSearchId']);

                return $data;
            })->all(),
            'creditsUsed' => 0,
            'credits' => $this->queries->credits(),
        ];
    }
}
