<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Jobs\JobsService;
use App\Modules\Odsign\OdsignEnvelopesService;
use App\Modules\Odsign\OdsignWebhooksService;
use Illuminate\Support\ServiceProvider;

/** Integração Asaas (doc 06 Parte A): gateways real/simulado, recepção e processamento de webhooks, A2 do escritório. */
class AsaasModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(WebhooksService::class);
    }

    public function boot(): void
    {
        if ($this->app->runningInConsole()) {
            $this->commands([FeeCodeCleanupCommand::class]);
        }
        $jobs = $this->app->make(JobsService::class);
        $webhooks = fn (): WebhooksService => $this->app->make(WebhooksService::class);
        $tenantAsaas = fn (): TenantAsaasService => $this->app->make(TenantAsaasService::class);

        $webhooks()->registerHandler('TENANT', static fn ($evt) => $tenantAsaas()->handleEvent($evt));
        // Os eventos do ODSign usam a mesma tabela: varredura e reprocessamento os entregam ao tratador dele.
        $webhooks()->registerHandler(OdsignWebhooksService::PROVIDER, fn ($evt) => Ctx::runAsTenant((string) $evt->tenantId, fn () => $this->app->make(OdsignEnvelopesService::class)
            ->handleEvent((string) $evt->eventType, (string) data_get($evt->payload, 'envelope.id', ''))));
        $jobs->register('asaas.webhook.process', static fn (array $d) => $webhooks()->process($d['id']));
        // Boleto de cada cobrança emitida nos documentos do Orvya (Asaas e Efí).
        $jobs->register(ChargeSlipArchive::JOB, fn (array $d) => $this->app->make(ChargeSlipArchive::class)->run($d));
        $jobs->cron('asaas.webhook.sweep', '*/5 * * * *', static fn () => $webhooks()->sweep());
        $jobs->cron('asaas.keepalive', '0 6 * * 1', static fn () => $tenantAsaas()->keepalive());
    }
}
