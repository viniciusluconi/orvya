<?php

namespace App\Modules\Calculations;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Registro do job de sincronização e do agendamento de índices (construtor de CalculationIndicesService no original). */
class CalculationsModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->register('calculations.indices.sync', [CalculationIndicesService::class, 'syncJob']);
        $jobs->cron('calculations.indices.tick', '* * * * *', [CalculationIndicesService::class, 'tickJob']);
    }
}
