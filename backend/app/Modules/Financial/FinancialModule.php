<?php

namespace App\Modules\Financial;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Crons do financeiro, registrados no original pelos construtores de EntriesService e BillsService. */
class FinancialModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->cron('financial.recurring', '0 1 * * *', fn () => $this->app->make(EntriesService::class)->extendRecurring());
        $jobs->cron('bills.overdue', '0 8 * * *', fn () => $this->app->make(BillsService::class)->markOverdue());
    }
}
