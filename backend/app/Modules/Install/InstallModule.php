<?php

namespace App\Modules\Install;

use Illuminate\Support\ServiceProvider;

/** Registro do módulo de instalação. */
class InstallModule extends ServiceProvider
{
    public function boot(): void
    {
        if ($this->app->runningInConsole()) {
            $this->commands([InstallTokenCommand::class]);
        }
    }
}
