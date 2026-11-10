<?php

namespace App\Providers;

use App\Core\Database\PgConnection;
use App\Core\Jobs\JobsService;
use App\Core\Modules;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\EventsService;
use App\Core\Services\InstallationStateService;
use App\Core\Services\MailService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use Illuminate\Database\Connection;
use Illuminate\Support\Carbon;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public array $singletons = [
        JobsService::class,
        SettingsService::class,
        StorageService::class,
        SessionService::class,
        AuditService::class,
        RateLimitService::class,
        EventsService::class,
        InstallationStateService::class,
        MailService::class,
        EngineClient::class,
    ];

    public function register(): void
    {
        Connection::resolverFor('pgsql', static fn ($connection, $database, $prefix, $config) => new PgConnection($connection, $database, $prefix, $config));

        foreach (Modules::providers() as $provider) {
            $this->app->register($provider);
        }
    }

    public function boot(): void
    {
        // Datas em ISO 8601 com milissegundos, como o JSON da API original.
        Carbon::serializeUsing(static fn (Carbon $date) => $date->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'));

        $this->app->make(MailService::class)->registerJobs();
    }
}
