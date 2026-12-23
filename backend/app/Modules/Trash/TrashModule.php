<?php

namespace App\Modules\Trash;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Rotina da lixeira de contatos, processos, atendimentos e documentos. */
class TrashModule extends ServiceProvider
{
    public const CRON = 'crm.trash.purge';

    public function boot(): void
    {
        $this->app->make(JobsService::class)->cron(self::CRON, '45 4 * * *', [TrashService::class, 'purgeJob']);
        if ($this->app->runningInConsole()) {
            $this->commands([SecretMatterLinksCommand::class]);
        }
    }
}
