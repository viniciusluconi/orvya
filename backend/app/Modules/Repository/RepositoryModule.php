<?php

namespace App\Modules\Repository;

use App\Modules\Repository\Console\AdminTaskRunCommand;
use App\Modules\Repository\Console\AdminTasksWorkerCommand;
use Illuminate\Support\ServiceProvider;

/**
 * Super Admin › Repositório: operações de Git pelo painel (estado, commit, envio e pull do GitHub) e as notas da versão
 * no CHANGELOG.md. O executor roda à parte (serviço reviewer do Docker Compose, perfil review).
 */
class RepositoryModule extends ServiceProvider
{
    public function boot(): void
    {
        if ($this->app->runningInConsole()) {
            $this->commands([AdminTasksWorkerCommand::class, AdminTaskRunCommand::class]);
        }
    }
}
