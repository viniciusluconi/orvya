<?php

namespace App\Modules\Odsign;

use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Jobs do módulo ODSign: conta criada no cadastro, eventos do aplicativo, importação, releitura do plano e conferência. */
class OdsignModule extends ServiceProvider
{
    public function boot(): void
    {
        if ($this->app->runningInConsole()) {
            $this->commands([ArchiveSignedCommand::class]);
        }
        $jobs = $this->app->make(JobsService::class);
        $envelopes = fn (): OdsignEnvelopesService => $this->app->make(OdsignEnvelopesService::class);
        $webhooks = fn (): OdsignWebhooksService => $this->app->make(OdsignWebhooksService::class);
        $jobs->register('odsign.webhook.process', static fn (array $d) => $webhooks()->process((string) $d['id']));
        // Na conexão: importação completa dos envelopes que o token alcança (contexto do escritório que conectou). Com
        // `resume`, o resto de uma leitura que parou no limite de páginas.
        $jobs->register('odsign.sync', static fn (array $d) => $envelopes()->sync((bool) ($d['full'] ?? false), $d['resume'] ?? null));
        // account.plan_changed: relê o plano, os limites e as formas disponíveis da conta conectada.
        $connections = fn (): OdsignConnectionService => $this->app->make(OdsignConnectionService::class);
        $jobs->register('odsign.account.refresh', static function () use ($connections) {
            $c = $connections()->connection();
            if ($c && in_array($c->status, OdsignConnectionService::LIVE, true)) {
                $connections()->refreshAccount($c, 0);
            }
        });
        // Conta ODSign criada junto com o cadastro do escritório (OdsignProvisioningService).
        $jobs->register(OdsignProvisioningService::JOB, fn (array $d, JobHandle $job) => $this->app->make(OdsignProvisioningService::class)
            ->run((string) ($d['userId'] ?? $d['__userId'] ?? ''), $job->attemptsMade + 1 >= $job->maxAttempts));
        // Conferência de hora em hora recomendada pelo ODSign, aqui a cada 30 minutos: recupera eventos perdidos.
        $jobs->cron('odsign.sync.all', '7,37 * * * *', static fn () => $envelopes()->syncAll());
    }
}
