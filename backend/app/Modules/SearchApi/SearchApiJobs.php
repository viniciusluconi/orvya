<?php

namespace App\Modules\SearchApi;

use App\Core\Context\Ctx;
use App\Core\Services\EngineClient;
use App\Core\Services\FeatureAccess;
use App\Core\Services\MailTemplates;
use App\Core\Services\SettingsService;
use App\Models\ProcessMonitoring;
use App\Models\PublicationSearch;
use App\Models\ServiceHeartbeat;
use App\Models\Tenant;
use App\Modules\Alerts\AlertsService;
use App\Modules\Publications\PublicationCaptureAlerts;
use App\Modules\Subscription\TenantLifecycleService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Crons `searchApi.*`: a execução fica em `POST /v1/court/jobs/<nome>`; o agendamento, as cotas e a entrega de avisos ficam aqui. */
class SearchApiJobs
{
    private const TIMEOUT = 1800;

    public const CAPTURE_FAILURE = 'Não foi possível consultar o DJEN na última captura. O período será lido de novo na próxima rodada.';

    /** Situação do aviso de falha do JUS.BR (`since`: primeira falha vista; `alertedAt`: e-mail enviado). */
    private const JUSBR_ALERT_KEY = 'ops.alert.searchApi.JUSBR';

    /** Minutos de falha contínua antes do e-mail (uma suspensão `FORBIDDEN` se desfaz sozinha em 30 min). */
    private const JUSBR_ALERT_AFTER_MINUTES = 20;

    public function __construct(
        private EngineClient $engine,
        private AlertsService $alerts,
        private PlanLimitsService $limits,
        private SettingsService $settings,
        private TenantLifecycleService $lifecycle,
        private PublicationCaptureAlerts $captureAlerts,
    ) {}

    /**
     * Aviso por e-mail aos Super Admins quando o JUS.BR fica parado: o engine marca o card de serviços com falha ao
     * suspender a conta (certificado recusado, acesso negado) e volta ao normal quando ela responde. Com a integração
     * ligada e a falha por mais de `JUSBR_ALERT_AFTER_MINUTES`, sai um e-mail por ocorrência, e outro na volta. Antes, a
     * suspensão de 24/11/2026 passou 8 dias despercebida.
     *
     * @return array<string, mixed>
     */
    public function alertSourceHealth(): array
    {
        $integration = $this->settings->get('searchApi.integration.JUSBR');
        $enabled = is_array($integration) && ($integration['enabled'] ?? false) === true;
        $beat = ServiceHeartbeat::admin()->find('JUSBR');
        $state = $this->settings->get(self::JUSBR_ALERT_KEY);
        $state = is_array($state) ? $state : null;
        $panel = 'Abra Super Admin › API Buscas › JUS.BR e use "Testar".';
        if (! $enabled || ! $beat || $beat->ok) {
            if ($state !== null) {
                if (! empty($state['alertedAt'])) {
                    $this->lifecycle->notifySuperAdmins('ops.alert', 'JUS.BR voltou a funcionar — Orvya', 'JUS.BR normalizado',
                        '<p>A integração com o JUS.BR voltou a responder'.($enabled ? '' : ' (ou foi desligada no painel)').'. As buscas e o monitoramento voltam a usá-la.</p>');
                }
                $this->settings->remove(self::JUSBR_ALERT_KEY);
            }

            return ['failing' => false];
        }
        $since = isset($state['since']) ? Carbon::parse($state['since']) : ($beat->lastSeenAt ?? Carbon::now());
        if ($state === null) {
            $state = ['since' => $since->toIso8601String()];
            $this->settings->set(self::JUSBR_ALERT_KEY, $state);
        }
        if (empty($state['alertedAt']) && $since->lte(Carbon::now()->subMinutes(self::JUSBR_ALERT_AFTER_MINUTES))) {
            $when = $since->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y \à\s H:i');
            $this->lifecycle->notifySuperAdmins('ops.alert', 'JUS.BR suspenso — Orvya', 'Integração JUS.BR suspensa',
                '<p>A integração com o JUS.BR está parada desde '.MailTemplates::escapeHtml($when).'. Enquanto isso, as buscas por OAB e o monitoramento seguem só com as demais fontes.</p>'
                .'<p>Motivo informado: '.MailTemplates::escapeHtml((string) ($beat->message ?: 'sem detalhe')).'</p><p>'.$panel.'</p>');
            $this->settings->set(self::JUSBR_ALERT_KEY, [...$state, 'alertedAt' => Carbon::now()->toIso8601String()]);
        }

        return ['failing' => true, 'since' => $since->toIso8601String()];
    }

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

    /**
     * Captura do DJEN com a situação visível ao escritório: as pesquisas que falharam ficam com `lastError` (a falha não
     * avança `lastSyncAt`, então o período é lido de novo na rodada seguinte) e as lidas voltam ao normal. Sem resposta do
     * serviço, as pesquisas que a rodada leria e não chegou a ler ficam marcadas, e o erro segue para a fila registrar a
     * falha do cron. Os avisos saem do banco, responda o serviço ou não: antes da rodada, os que uma parada deste processo
     * tenha deixado na fila; depois dela, os das publicações novas.
     */
    public function capturePublications(): mixed
    {
        $this->captureAlerts->deliver();
        $startedAt = Carbon::now();
        try {
            $result = $this->run('searchApi.publications');
        } catch (Throwable $error) {
            $eligible = $this->captureEligible($startedAt);
            $read = PublicationSearch::admin()->whereIn('id', $eligible)->where('lastSyncAt', '>=', $startedAt)->pluck('id')->all();
            $this->clearCaptureFailure($read);
            $this->markCaptureFailure(array_values(array_diff($eligible, $read)));

            throw $error;
        } finally {
            $this->captureAlerts->deliver();
        }
        $ids = static fn (string $key) => is_array($result) && is_array($result[$key] ?? null) ? array_values(array_filter($result[$key], is_string(...))) : [];
        $this->clearCaptureFailure($ids('synced'));
        $this->markCaptureFailure($ids('failed'));

        return $result;
    }

    /**
     * As pesquisas que a rodada leria, com os mesmos filtros do serviço: ativas, fora da carência e de escritório ativo
     * (ou em teste), não excluído e com publicações no plano. As demais não recebem o aviso de falha.
     *
     * @return list<string>
     */
    private function captureEligible(Carbon $at): array
    {
        $rows = PublicationSearch::admin()->where('isActive', true)->where('activeFrom', '<=', $at)->get(['id', 'tenantId']);
        $offices = $rows->pluck('tenantId')->unique()->values()->all();
        $usable = $offices === [] ? [] : Tenant::admin()->whereIn('id', $offices)->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])->pluck('id')->all();
        $usable = array_flip(array_filter($usable, static fn (string $id) => FeatureAccess::enabled('publications', $id)));

        return $rows->filter(static fn ($row) => isset($usable[$row->tenantId]))->pluck('id')->values()->all();
    }

    /** @param list<string> $ids */
    private function clearCaptureFailure(array $ids): void
    {
        if ($ids === []) {
            return;
        }
        PublicationSearch::admin()->whereIn('id', $ids)->whereNotNull('lastError')->update(['lastError' => null, 'lastErrorAt' => null]);
    }

    /** @param list<string> $ids */
    private function markCaptureFailure(array $ids): void
    {
        if ($ids === []) {
            return;
        }
        PublicationSearch::admin()->whereIn('id', $ids)->update(['lastError' => self::CAPTURE_FAILURE, 'lastErrorAt' => Carbon::now()]);
    }

    /**
     * Reconcilia as cotas de monitoramento dos escritórios ativos com a busca liberada, a cada 8 h. Antes
     * (até 03/12/2026) rodava antes do enriquecimento pelo DataJud, removido por não trazer resultado.
     */
    public function reconcileMonitoringQuotas(): mixed
    {
        $offices = ProcessMonitoring::admin()->where('requested', true)->distinct()->pluck('tenantId')->all();
        $active = Tenant::admin()->whereIn('id', $offices)->whereIn('status', ['ACTIVE', 'TRIAL'])->whereNull('deletedAt')->pluck('id')->all();
        foreach ($active as $tenantId) {
            if (FeatureAccess::enabled('lawsuitSearch', $tenantId)) {
                $this->limits->monitoringQuota($tenantId);
            }
        }

        return ['offices' => count($active)];
    }
}
