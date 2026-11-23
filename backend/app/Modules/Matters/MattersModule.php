<?php

namespace App\Modules\Matters;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/**
 * Processos: `CourtDataProvider` (provedor de dados judiciais) e `MattersService` são reutilizados por outros módulos
 * (busca automática de processos, publicações, portal). Em testes o provedor é o fictício, como em `test/helpers.ts`.
 */
class MattersModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(CourtDataProvider::class, $this->app->environment('testing') ? MockCourtDataProvider::class : EngineCourtDataProvider::class);
    }

    public function boot(): void
    {
        $this->app->make(JobsService::class)->register(MattersService::BULK_JOB, [MattersService::class, 'runQueuedBulk'], JobsService::LONG);
    }
}
