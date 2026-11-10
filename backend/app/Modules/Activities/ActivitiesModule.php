<?php

namespace App\Modules\Activities;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Crons das atividades (activity-jobs.service.ts). */
class ActivitiesModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->cron('activities.recurrence', '10 0 * * *', [ActivityJobsService::class, 'recurrenceJob']);
        $jobs->cron('activities.overdue', '0 7 * * *', [ActivityJobsService::class, 'overdueJob']);
        $jobs->cron('activities.alerts', '*/5 * * * *', [ActivityJobsService::class, 'internalAlertsJob']);
        $jobs->cron('alerts.dailyDigest', '30 6 * * *', [ActivityJobsService::class, 'dailyDigestJob']);
        $jobs->cron('activities.trash.purge', '30 4 * * *', [ActivityJobsService::class, 'purgeJob']);
    }
}
