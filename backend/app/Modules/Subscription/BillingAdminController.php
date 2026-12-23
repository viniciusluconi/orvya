<?php

namespace App\Modules\Subscription;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Services\AuditService;
use App\Core\Shared\Schemas\Common;
use App\Models\AuditLog;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\InvoicesAdminService as Inv;

/** Cobrança da plataforma no Super Admin (doc 06 §A.12.1): R = platform.read, B = platform.billing.write. */
#[RequirePlatformAreas('BILLING')]
class BillingAdminController extends Controller
{
    public function __construct(
        private BillingAdminQueries $q,
        private SubscriptionService $subs,
        private Inv $invoices,
        private DunningService $dunning,
        private ReconcileService $reconcile,
        private MetricsService $metrics,
        private AuditService $audit,
    ) {}

    private function tenantOfSub(string $id): string
    {
        return $this->subs->loadById($id)->tenantId;
    }

    private static function csv(string $body, string $name)
    {
        return Http::sendFile($body, "orvya-$name-".Http::stamp().'.csv', Http::CSV);
    }

    /** @return array<string, string> */
    private function flat(): array
    {
        return (array) $this->query(Common::flatQuerySchema());
    }

    // ---------------- assinaturas
    #[RequirePlatform('platform.read')]
    public function subscriptions()
    {
        return $this->q->subscriptions($this->flat());
    }

    #[RequirePlatform('platform.read')]
    public function subscriptionsCsv()
    {
        return self::csv($this->q->subscriptionsCsv($this->flat()), 'assinaturas');
    }

    #[RequirePlatform('platform.read')]
    public function subscription(string $id)
    {
        $s = $this->subs->loadById($id);
        $history = AuditLog::admin()->where('entity', 'Subscription')->where('entityId', $id)->orderBy('createdAt', 'desc')->limit(50)->get();

        return array_merge($this->subs->subscriptionView($s), ['tenant' => ['id' => $s->tenant->id, 'name' => $s->tenant->name, 'status' => $s->tenant->status], 'history' => $history]);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function previewChangePlan(string $id)
    {
        return $this->subs->previewChangePlan($this->tenantOfSub($id), $this->body(Schemas::subscriptionAdminChangePlan()), 'ADMIN');
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function changePlan(string $id)
    {
        return $this->subs->changePlan($this->tenantOfSub($id), $this->body(Schemas::subscriptionAdminChangePlan()), 'ADMIN');
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function cancel(string $id)
    {
        return $this->subs->cancel($this->tenantOfSub($id), $this->body(Schemas::subscriptionAdminCancel()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function reactivate(string $id)
    {
        $b = $this->body(Schemas::subscriptionReactivate());
        $tenantId = $this->tenantOfSub($id);
        $s = $this->subs->load($tenantId);
        if ($s->cancelAt && $s->status !== 'CANCELED') {
            return $this->subs->undoCancel($tenantId);
        }

        return $this->subs->reactivate($tenantId, $b);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function billingType(string $id)
    {
        return $this->subs->setBillingType($this->tenantOfSub($id), $this->body(Schemas::billingType())['billingType']);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function sync(string $id)
    {
        return $this->subs->sync($this->tenantOfSub($id));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function abandonCheckout(string $id)
    {
        return $this->subs->abandonCheckout($this->tenantOfSub($id), 'ADMIN');
    }

    #[RequirePlatform('platform.billing.write')]
    public function cancelScheduled(string $id)
    {
        return $this->subs->cancelScheduledChange($this->tenantOfSub($id));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function previewCheckout(string $id)
    {
        return $this->subs->previewCheckout($this->body(Schemas::checkoutPreview()), $this->tenantOfSub($id), 'ADMIN');
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function adminCheckout(string $id)
    {
        return $this->subs->adminCheckout($this->tenantOfSub($id), $this->body(Schemas::checkout()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function retryCheckout(string $id)
    {
        return $this->subs->retryCheckout($this->tenantOfSub($id));
    }

    // ---------------- faturas
    #[RequirePlatform('platform.read')]
    public function invoiceList()
    {
        return $this->invoices->list($this->flat());
    }

    #[RequirePlatform('platform.read')]
    public function invoiceCsv()
    {
        return self::csv($this->invoices->csv($this->flat()), 'cobrancas');
    }

    #[RequirePlatform('platform.billing.write')]
    public function createInvoice()
    {
        return $this->invoices->create($this->body(Schemas::invoiceCreate()));
    }

    #[RequirePlatform('platform.read')]
    public function invoice(string $id)
    {
        return $this->invoices->detail($id);
    }

    #[RequirePlatform('platform.read')]
    public function invoicePix(string $id)
    {
        return $this->invoices->pix($id);
    }

    #[RequirePlatform('platform.read')]
    public function resendPreview(string $id)
    {
        return $this->invoices->resendPreview($id);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(204)]
    public function resend(string $id)
    {
        $this->invoices->resend($id, $this->body(Schemas::resendInvoice())['to'] ?? null);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function cancelInvoice(string $id)
    {
        return $this->invoices->cancel($id, $this->body(Schemas::invoiceReason())['reason']);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function receiveInCash(string $id)
    {
        return $this->invoices->receiveInCash($id, $this->body(Schemas::receiveInCash()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function undoReceive(string $id)
    {
        return $this->invoices->undoReceiveInCash($id);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function refund(string $id)
    {
        $body = $this->body(Schemas::refund());

        // Dois estornos ao mesmo tempo devolveriam em dobro. A ferramenta do atendimento já chama o serviço dentro da trava dela.
        return $this->subs->withLock($this->invoices->tenantOf($id), fn () => $this->invoices->refund($id, $body));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function dueDate(string $id)
    {
        return $this->invoices->updateDueDate($id, $this->body(Schemas::dueDateUpdate())['dueDate']);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function syncInvoice(string $id)
    {
        return $this->invoices->sync($id);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(202)]
    public function simulate(string $id)
    {
        return $this->invoices->simulate($id, $this->body(Schemas::simulateInvoice())['event']);
    }

    // ---------------- inadimplência
    #[RequirePlatform('platform.read')]
    public function dunningList()
    {
        return $this->dunning->list($this->flat());
    }

    #[RequirePlatform('platform.read')]
    public function policy()
    {
        return $this->dunning->policy();
    }

    #[RequirePlatform('platform.billing.write')]
    public function savePolicy()
    {
        return $this->dunning->savePolicy($this->body(Schemas::dunningPolicy()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function pause(string $tenantId)
    {
        $b = $this->body(Schemas::dunningPause());

        return $this->dunning->pause($tenantId, $b['days'], $b['reason']);
    }

    // ---------------- conciliação
    #[RequirePlatform('platform.read')]
    public function runs()
    {
        return $this->reconcile->runs($this->flat());
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(202)]
    public function startRun()
    {
        return $this->reconcile->start($this->body(Schemas::reconcileRun())['scope'], ['async' => true]);
    }

    #[RequirePlatform('platform.read')]
    public function items()
    {
        return $this->reconcile->items($this->flat());
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function resolve(string $id)
    {
        $b = $this->body(Schemas::reconcileResolve());

        return $this->reconcile->resolve($id, $b['action'], $b['note'] ?? null);
    }

    // ---------------- webhooks
    #[RequirePlatform('platform.read')]
    public function events()
    {
        return $this->q->events($this->flat());
    }

    #[RequirePlatform('platform.read')]
    public function event(string $id)
    {
        return $this->q->event($id);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function reprocessFailed()
    {
        $b = (array) $this->body(Common::flatQuerySchema());
        // O original sobrescreve o filtro de status da tela com FAILED (REV-023).
        unset($b['status']);
        $total = $this->q->eventsWhere(WebhookEvent::admin(), $b)->where('status', 'FAILED')->count();
        // Mais antigas primeiro: quem repete a ação continua de onde o lote parou.
        $rows = $this->q->eventsWhere(WebhookEvent::admin(), $b)->where('status', 'FAILED')->orderBy('receivedAt')->orderBy('id')->limit(500)->pluck('id')->all();
        $webhooks = app(WebhooksService::class);
        foreach ($rows as $id) {
            $webhooks->reprocess($id);
        }
        $remaining = max(0, $total - count($rows));
        $this->audit->log(['action' => 'billing.webhook.reprocess_failed', 'entity' => 'WebhookEvent', 'tenantId' => null, 'after' => ['count' => count($rows), 'remaining' => $remaining]]);

        return ['queued' => count($rows), 'remaining' => $remaining];
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(202)]
    public function reprocess(string $id)
    {
        $e = WebhookEvent::admin()->find($id);
        if (! $e) {
            throw Errors::notFound('Evento não encontrado.');
        }
        if ($e->status === 'PROCESSED') {
            throw Errors::conflict('ALREADY_PROCESSED', 'Este evento já foi processado.');
        }
        $r = app(WebhooksService::class)->reprocess($id);
        $this->audit->log(['action' => 'billing.webhook.reprocess', 'entity' => 'WebhookEvent', 'entityId' => $id, 'tenantId' => $e->tenantId, 'before' => ['status' => $e->status], 'after' => $r ?? new \stdClass]);

        return $this->q->event($id);
    }

    #[RequirePlatform('platform.read')]
    public function webhookStatus()
    {
        return $this->q->webhookStatus();
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(204)]
    public function removeBackoff()
    {
        $asaas = app(AsaasService::class);
        $cfg = $asaas->platformConfig();
        if ($cfg['mode'] !== 'SIMULATED' && ! empty($cfg['webhookId'])) {
            $asaas->platform()->removeBackoff($cfg['webhookId']);
        }
        $this->audit->log(['action' => 'billing.webhook.remove_backoff', 'entity' => 'GlobalSetting', 'entityId' => 'billing.asaas', 'tenantId' => null]);
    }

    // ---------------- resumo (Cobranças)
    /** Indicadores do topo de Cobranças: receita recorrente, recebido no mês, em aberto, vencido e pendências. */
    #[RequirePlatform('platform.read')]
    public function summary()
    {
        return $this->metrics->summary();
    }

    // ---------------- métricas
    #[RequirePlatform('platform.read')]
    public function metricsGet()
    {
        $q = $this->flat();

        return $this->metrics->billingMetrics($q['from'] ?? null, $q['to'] ?? null);
    }

    #[RequirePlatform('platform.read')]
    public function metricsCsv()
    {
        $q = $this->flat();
        $m = $this->metrics->billingMetrics($q['from'] ?? null, $q['to'] ?? null);

        return self::csv(Inv::toCsv(
            ['Mês', 'MRR', 'Novo MRR', 'Expansão', 'Contração', 'Churn MRR', 'Recebido', 'Vencido', 'Pagantes'],
            array_map(static fn ($s) => [$s['month'], Inv::brNum($s['mrr']), Inv::brNum($s['newMrr']), Inv::brNum($s['expansionMrr']), Inv::brNum($s['contractionMrr']), Inv::brNum($s['churnedMrr']), Inv::brNum($s['received']), Inv::brNum($s['overdue']), $s['payingTenants']], $m['series']),
        ), 'metricas');
    }
}
