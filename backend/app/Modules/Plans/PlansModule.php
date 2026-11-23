<?php

namespace App\Modules\Plans;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Job do reajuste em lote dos planos (plans.service.ts). */
class PlansModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->register('subscriptions.repriceBatch', static fn (array $d) => app(PlansService::class)->repriceBatch((string) $d['planId'], $d['runId'] ?? null), JobsService::LONG);
    }
}
