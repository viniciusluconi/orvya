<?php

namespace App\Modules\Odsign;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Jobs do módulo ODSign: processamento dos webhooks, importação da conta e conferência periódica. */
class OdsignModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $envelopes = fn (): OdsignEnvelopesService => $this->app->make(OdsignEnvelopesService::class);
        $webhooks = fn (): OdsignWebhooksService => $this->app->make(OdsignWebhooksService::class);
        $jobs->register('odsign.webhook.process', static fn (array $d) => $webhooks()->process((string) $d['id']));
        // Na conexão: importação completa dos envelopes que o token alcança (contexto do escritório que conectou).
        $jobs->register('odsign.sync', static fn (array $d) => $envelopes()->sync((bool) ($d['full'] ?? false)));
        // Conferência de hora em hora recomendada pelo ODSign, aqui a cada 30 minutos: recupera eventos perdidos.
        $jobs->cron('odsign.sync.all', '7,37 * * * *', static fn () => $envelopes()->syncAll());
    }
}
