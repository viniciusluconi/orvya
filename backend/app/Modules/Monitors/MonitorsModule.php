<?php

namespace App\Modules\Monitors;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Jobs e crons da busca automática (construtor de `MonitorsService` no original). */
class MonitorsModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->register('monitors.search', [MonitorsService::class, 'jobSearch']);
        $jobs->register(MonitorsService::IMPORT_JOB, [MonitorsService::class, 'jobImportBatch'], JobsService::LONG);
        $jobs->register('monitors.auto-import', [MonitorsService::class, 'jobAutoImport']);
        $jobs->cron('monitors.auto-import.recover', '* * * * *', [MonitorsService::class, 'recoverAutoImports']);
        $jobs->cron('monitors.search.recover', '* * * * *', [MonitorsService::class, 'recoverSearches']);
        $jobs->cron('monitors.sync', '* * * * *', [MonitorsService::class, 'cronSync']);
        $jobs->register('monitors.collect', [MonitorsService::class, 'jobCollect']);
        $jobs->cron('monitors.oab.weekly', '0 5 * * 0', [MonitorsService::class, 'rerunOab']);
    }
}
