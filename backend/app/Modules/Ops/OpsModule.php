<?php

namespace App\Modules\Ops;

use App\Core\Jobs\JobsService;
use Illuminate\Console\Events\CommandFinished;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\ServiceProvider;
use Throwable;

/** ops-agent, Infraestrutura (VPS), Docker Manager e alertas de infraestrutura (ops.module.ts). */
class OpsModule extends ServiceProvider
{
    public function register(): void
    {
        // Os hooks de operação e a memória do servidor primário vivem nestas instâncias.
        $this->app->singleton(OpsServersService::class);
        $this->app->singleton(OpsOperationsService::class);
    }

    public function boot(): void
    {
        $app = $this->app;
        $jobs = $app->make(JobsService::class);
        $jobs->register('ops.operation.execute', static fn (array $d) => $app->make(OpsOperationsService::class)->handleExecute($d));
        $jobs->cron('ops.operations.reconcile', '* * * * *', static fn () => $app->make(OpsOperationsService::class)->reconcile());
        $jobs->cron('ops.metrics.pull', '* * * * *', static fn () => $app->make(OpsMetricsService::class)->pullAll());
        $jobs->cron('ops.metrics.rollup', '*/5 * * * *', static fn () => $app->make(OpsMetricsService::class)->rollupAll());
        $jobs->cron('ops.metrics.prune', '45 4 * * *', static fn () => $app->make(OpsMetricsService::class)->prune());
        $jobs->cron('ops.alerts.eval', '* * * * *', static fn () => $app->make(OpsAlertsService::class)->evaluateAll());
        $jobs->cron('ops.httpchecks.run', '*/30 * * * * *', static fn () => $app->make(OpsHttpChecksService::class)->runDue());

        $app->resolving(OpsOperationsService::class, static function (OpsOperationsService $ops) use ($app) {
            $ops->registerHook('stack.version', static fn ($op) => $app->make(OpsDockerService::class)->recordStackVersion($op));
        });

        if (! $app->runningInConsole()) {
            return;
        }
        // O original registra o servidor primário e os padrões ao subir a API; aqui, ao fim de cada `orvya:setup`.
        Event::listen(CommandFinished::class, static function (CommandFinished $event) use ($app) {
            if ($event->command !== 'orvya:setup' || $event->exitCode !== 0) {
                return;
            }
            try {
                $app->make(OpsServersService::class)->ensurePrimary();
                $app->make(OpsDefaultsService::class)->ensure();
            } catch (Throwable $e) {
                Log::warning("padrões de ops não criados: {$e->getMessage()}");
            }
        });
    }
}
