<?php

namespace App\Modules\Acquisition;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Crons de entrega e expiração das conversões (acquisition.service.ts). */
class AcquisitionModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->cron('acquisition.deliver', '* * * * *', static fn () => app(AcquisitionService::class)->deliver());
        $jobs->cron('acquisition.expire', '15 * * * *', static fn () => app(AcquisitionService::class)->expire());
    }
}
