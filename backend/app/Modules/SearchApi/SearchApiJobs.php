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

    /** Situação do aviso de falha de cada fonte (`since`: primeira falha vista; `alertedAt`: e-mail enviado). */
    private const SOURCE_ALERT_KEY = 'ops.alert.searchApi.';

    /**
     * Fontes que avisam os Super Admins quando param. `after`: minutos de falha contínua antes do e-mail. No JUS.BR, a
     * suspensão por recusa se desfaz sozinha em 30 min. O DJEN só é consultado de 2 em 2 horas, na captura: o prazo passa
     * de uma rodada, para a falha de minutos que a rodada seguinte resolve não virar e-mail.
     */
    private const SOURCES = [
        'JUSBR' => [
            'name' => 'JUS.BR', 'after' => 20, 'down' => ['JUS.BR suspenso', 'Integração JUS.BR suspensa'],
            'effect' => 'Enquanto isso, as buscas por OAB e o monitoramento seguem só com as demais fontes.',
            'recovered' => 'As buscas e o monitoramento voltam a usá-la.', 'page' => 'JUS.BR',
        ],
        'DJEN' => [
            'name' => 'DJEN', 'after' => 130, 'down' => ['DJEN parado', 'Captura de publicações parada'],
            'effect' => 'Enquanto isso, nenhum escritório recebe publicações novas pela captura automática.',
            'recovered' => 'A próxima captura lê também o período em que ela ficou parada.', 'page' => 'Fontes do CNJ',
        ],
    ];

    public function __construct(
        private EngineClient $engine,
        private AlertsService $alerts,
        private PlanLimitsService $limits,
        private SettingsService $settings,
        private TenantLifecycleService $lifecycle,
        private PublicationCaptureAlerts $captureAlerts,
    ) {}

    /**
     * Aviso por e-mail aos Super Admins quando uma fonte fica parada: o engine marca o card de serviços com falha (conta
     * suspensa, acesso recusado, falhas seguidas) e volta ao normal quando ela responde. Com a integração ligada e a falha
     * por mais tempo que o da fonte, sai um e-mail por ocorrência, e outro na volta. Antes, a suspensão do JUS.BR de
     * 24/11/2026 passou 8 dias despercebida, e a parada do DJEN não avisava ninguém.
     *
     * @return array<string, array<string, mixed>>
     */
    public function alertSourceHealth(): array
    {
        return array_map(fn (string $service) => $this->alertSource($service, self::SOURCES[$service]), array_combine(array_keys(self::SOURCES), array_keys(self::SOURCES)));
    }

    /**
     * @param  array{name: string, after: int, down: array{string, string}, effect: string, recovered: string, page: string}  $source
     * @return array<string, mixed>
     */
    private function alertSource(string $service, array $source): array
    {
        ['name' => $name] = $source;
        $integration = $this->settings->get("searchApi.integration.$service");
        // O DJEN é público e não se desliga; o JUS.BR nasce desligado.
        $enabled = (is_array($integration) ? $integration['enabled'] ?? null : null) ?? $service === 'DJEN';
        $beat = ServiceHeartbeat::admin()->find($service);
        $key = self::SOURCE_ALERT_KEY.$service;
        $state = $this->settings->get($key);
        $state = is_array($state) ? $state : null;
        if ($enabled !== true || ! $beat || $beat->ok) {
            if ($state !== null) {
                if (! empty($state['alertedAt'])) {
                    $this->lifecycle->notifySuperAdmins('ops.alert', "$name voltou a funcionar — Orvya", "$name normalizado",
                        "<p>A integração com o $name voltou a responder".($enabled ? '' : ' (ou foi desligada no painel)').". {$source['recovered']}</p>");
                }
                $this->settings->remove($key);
            }

            return ['failing' => false];
        }
        // Até a 2.15.0, a volta do DJEN só era gravada pelo "Testar": um card em falha há dias não prova que ele parou, e a
        // contagem começa na primeira vez que o alerta o vê.
        $since = isset($state['since']) ? Carbon::parse($state['since']) : ($service === 'DJEN' ? Carbon::now() : $beat->lastSeenAt ?? Carbon::now());
        if ($state === null) {
            $state = ['since' => $since->toIso8601String()];
            $this->settings->set($key, $state);
        }
        if (empty($state['alertedAt']) && $since->lte(Carbon::now()->subMinutes($source['after']))) {
            $when = $since->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y \à\s H:i');
            [$subject, $title] = $source['down'];
            $this->lifecycle->notifySuperAdmins('ops.alert', "$subject — Orvya", $title,
                "<p>A integração com o $name está parada desde ".MailTemplates::escapeHtml($when).". {$source['effect']}</p>"
                .'<p>Motivo informado: '.MailTemplates::escapeHtml((string) ($beat->message ?: 'sem detalhe'))."</p><p>Abra Super Admin › Integrações › Consultas judiciais › {$source['page']} e use \"Testar\".</p>");
            $this->settings->set($key, [...$state, 'alertedAt' => Carbon::now()->toIso8601String()]);
        }

        return ['failing' => true, 'since' => $since->toIso8601String()];
    }

    public function run(string $name): mixed
    {
        // Cron sem escritório: o `tenantId` do contexto não vai junto.
        $requestId = Ctx::get()->requestId;
        $response = $this->engine->json('/v1/court/jobs/'.$name, ['context' => $requestId !== null ? ['requestId' => $requestId] : new \stdClass, 'data' => new \stdClass], self::TIMEOUT);
        // Só o serviço da versão anterior ainda manda avisos na resposta (troca de versão no meio de uma rodada).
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
