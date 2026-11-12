<?php

namespace App\Modules\Reviews;

use App\Modules\Reviews\Console\AdminTaskRunCommand;
use App\Modules\Reviews\Console\ReviewMcpCommand;
use App\Modules\Reviews\Console\ReviewRunCommand;
use App\Modules\Reviews\Console\ReviewsWorkerCommand;
use Illuminate\Support\ServiceProvider;

/**
 * Revisões por IA de módulos e integrações, integração com a Anthropic (API e Claude Code) e operações de Git do
 * Super Admin. O executor roda à parte (serviço reviewer); as verificações rodam no contêiner review-checks.
 */
class ReviewsModule extends ServiceProvider
{
    public function boot(): void
    {
        if ($this->app->runningInConsole()) {
            $this->commands([ReviewsWorkerCommand::class, ReviewRunCommand::class, AdminTaskRunCommand::class, ReviewMcpCommand::class]);
        }
    }
}
