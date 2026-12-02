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
        // A busca por OAB espera o engine por até EngineCourtDataProvider::OAB_TIMEOUT: o prazo do job fica acima dele (com
        // `failOnTimeout`, o corte do worker marcava a busca de um advogado com muitos processos como interrompida aos
        // 30 min). Fica na fila principal: na longa, dois workers dividem a vez com rotinas de até 30 min.
        $jobs->register('monitors.search', [MonitorsService::class, 'jobSearch'], ['timeout' => 3400]);
        $jobs->register(MonitorsService::IMPORT_JOB, [MonitorsService::class, 'jobImportBatch'], JobsService::LONG);
        $jobs->register('monitors.auto-import', [MonitorsService::class, 'jobAutoImport']);
        $jobs->cron('monitors.auto-import.recover', '* * * * *', [MonitorsService::class, 'recoverAutoImports']);
        $jobs->cron('monitors.search.recover', '* * * * *', [MonitorsService::class, 'recoverSearches']);
        $jobs->cron('monitors.sync', '* * * * *', [MonitorsService::class, 'cronSync']);
        $jobs->register('monitors.collect', [MonitorsService::class, 'jobCollect']);
        $jobs->cron('monitors.oab.weekly', '0 5 * * 0', [MonitorsService::class, 'rerunOab'], JobsService::LONG);
    }
}
