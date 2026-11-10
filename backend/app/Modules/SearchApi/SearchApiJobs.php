<?php

namespace App\Modules\SearchApi;

use App\Core\Context\Ctx;
use App\Core\Services\EngineClient;
use App\Models\ProcessMonitoring;
use App\Models\Tenant;
use App\Modules\Alerts\AlertsService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Crons `searchApi.*`: a execução fica em `POST /v1/court/jobs/<nome>`; o agendamento, as cotas e a entrega de avisos ficam aqui. */
class SearchApiJobs
{
    private const TIMEOUT = 1800;

    public function __construct(
        private EngineClient $engine,
        private AlertsService $alerts,
        private SearchApiService $searchApi,
        private PlanLimitsService $limits,
    ) {}

    public function run(string $name): mixed
    {
        // Cron sem escritório: o `tenantId` do contexto não vai junto.
        $requestId = Ctx::get()->requestId;
        $response = $this->engine->json('/v1/court/jobs/'.$name, ['context' => $requestId !== null ? ['requestId' => $requestId] : new \stdClass, 'data' => new \stdClass], self::TIMEOUT);
        foreach (is_array($response['alerts'] ?? null) ? $response['alerts'] : [] as $alert) {
            try {
                $this->alerts->notify($alert['userIds'], $alert['input']);
            } catch (Throwable $error) {
                Log::warning("Aviso de $name não entregue: ".$error->getMessage());
            }
        }

        return $response['result'] ?? null;
    }

    /** Mesmas guardas de `enrichDatajud` antes de reconciliar as cotas, que o serviço Node não faz. */
    public function enrichDatajud(): mixed
    {
        $source = $this->searchApi->source('DATAJUD');
        if (! ($source->enabled ?? false) || ! ($source->configured ?? false)) {
            return ['enriched' => 0];
        }
        $offices = ProcessMonitoring::admin()->where('requested', true)->distinct()->pluck('tenantId')->all();
        $active = Tenant::admin()->whereIn('id', $offices)->whereIn('status', ['ACTIVE', 'TRIAL'])->whereNull('deletedAt')->pluck('id')->all();
        foreach ($active as $tenantId) {
            $this->limits->monitoringQuota($tenantId);
        }

        return $this->run('searchApi.datajud.enrich');
    }
}
