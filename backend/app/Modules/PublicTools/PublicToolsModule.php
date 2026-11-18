<?php

namespace App\Modules\PublicTools;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/**
 * Ferramentas públicas do site (iscas): a busca pela OAB, com o job que consulta o DJEN em baixa prioridade. O site
 * externo a chama pelas rotas com chave do módulo PublicSite (`/public/site/oab-preview*`).
 */
class PublicToolsModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $preview = fn (): OabPreviewService => $this->app->make(OabPreviewService::class);
        $jobs->register(OabPreviewService::JOB, static fn (array $d) => $preview()->run((string) $d['id'], (string) $d['oab'], (string) $d['uf']));
    }
}
