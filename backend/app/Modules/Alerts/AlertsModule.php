<?php

namespace App\Modules\Alerts;

use App\Core\Jobs\JobsService;
use Illuminate\Console\Events\CommandFinished;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\ServiceProvider;

/**
 * Push dos avisos (job `push.alert.send`) e, ao fim de cada `orvya:setup`, a atualização dos avisos anteriores à
 * separação de audiências (o original a fazia ao iniciar a API).
 */
class AlertsModule extends ServiceProvider
{
    public function register(): void
    {
        // Um cliente por processo: no worker, a conexão HTTP/2 e o JWT do APNs passam de um job para o outro.
        $this->app->singleton(ApnsClient::class);
        $this->app->singleton(FcmClient::class);
    }

    public function boot(): void
    {
        $this->app->make(JobsService::class)->register(PushService::JOB, [PushService::class, 'sendJob']);
        if (! $this->app->runningInConsole()) {
            return;
        }
        Event::listen(CommandFinished::class, function (CommandFinished $event) {
            if ($event->command === 'orvya:setup' && $event->exitCode === 0) {
                $this->app->make(AlertsService::class)->onModuleInit();
            }
        });
    }
}
