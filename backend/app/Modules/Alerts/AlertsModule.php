<?php

namespace App\Modules\Alerts;

use Illuminate\Console\Events\CommandFinished;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\ServiceProvider;

/** O original atualiza os avisos anteriores à separação de audiências ao iniciar a API; aqui, ao fim de cada `orvya:setup`. */
class AlertsModule extends ServiceProvider
{
    public function boot(): void
    {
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
