<?php

namespace App\Modules\Subscription;

use App\Core\Jobs\JobsService;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Support\ServiceProvider;

/** Assinatura da plataforma (A1): contratação, ciclo de vida, webhooks da plataforma, régua, conciliação e métricas. */
class SubscriptionModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->cron('subscriptions.applyScheduled', '20 0 * * *', static fn () => app(SubscriptionService::class)->applyScheduled());
        $jobs->cron('trial.expire', '30 0 * * *', static fn () => app(SubscriptionService::class)->expireTrials());
        // Aviso 2 dias antes do fim do teste (o de teste encerrado sai no trial.expire).
        $jobs->cron('trial.ending.notice', '10 9 * * *', static fn () => app(TrialMessagesService::class)->endingSoon());
        $jobs->cron('trial.oab.reminder', '0 12 * * *', static fn () => app(TrialMessagesService::class)->oabReminder());
        $jobs->cron('limits.expire', '40 0 * * *', static fn () => app(SubscriptionService::class)->expireCustomLimits());
        $jobs->cron('subscriptions.dunning', '0 9 * * *', static fn () => app(DunningService::class)->run());
        $jobs->cron('platform.metrics.snapshot', '55 23 * * *', static fn (array $d = []) => app(MetricsService::class)->snapshot($d['date'] ?? null));
        $jobs->cron('asaas.reconcile', '0 3 * * *', static fn () => app(ReconcileService::class)->run('PLATFORM'));
        $jobs->cron('asaas.reconcile.tenants', '30 3 * * *', static fn () => app(ReconcileService::class)->run('TENANTS'));
        $jobs->register('asaas.reconcile.run', static fn (array $d) => app(ReconcileService::class)->execute((string) $d['runId'], (string) $d['scope']), JobsService::LONG);
        $jobs->register('billing.invoice.verify', static function (array $d) {
            $result = app(InvoicesAdminService::class)->sync((string) $d['id']);
            if ($result['issuanceStatus'] === 'VERIFYING') {
                throw new \RuntimeException('O provedor ainda não confirmou a emissão; consulta será repetida.');
            }

            return $result;
        });

        // Processador dos webhooks da plataforma. O AsaasModule pode resolver o serviço (singleton) antes deste
        // provider: nesse caso o registro é feito já, sem depender da ordem dos módulos.
        $register = static function (WebhooksService $webhooks, $app) {
            $webhooks->registerHandler('PLATFORM', static fn ($evt) => $app->make(BillingEventsService::class)->handle($evt));
        };
        if ($this->app->resolved(WebhooksService::class)) {
            $register($this->app->make(WebhooksService::class), $this->app);
        } else {
            $this->app->resolving(WebhooksService::class, $register);
        }
    }
}
