<?php

namespace App\Modules\SearchApi;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Agendamento dos crons da API Buscas, com os padrões do original. */
class SearchApiModule extends ServiceProvider
{
    private const CRONS = [
        'searchApi.sessions' => '* * * * *',
        'searchApi.captcha.balance' => '0 */6 * * *',
        'searchApi.dailyList' => '35 * * * *',
        'searchApi.probes' => '0 4 * * 1',
        'searchApi.probes.retry' => '0 11,15 * * 1-5',
        'searchApi.metrics' => '15 3 * * *',
        'searchApi.cleanup' => '30 3 * * *',
    ];

    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        // Todos chamam o engine e esperam até 30 min: ficam na fila longa, fora do caminho de e-mails e webhooks.
        foreach (self::CRONS as $name => $pattern) {
            $jobs->cron($name, $pattern, static fn () => app(SearchApiJobs::class)->run($name), JobsService::LONG);
        }
        $jobs->cron('searchApi.quota.reconcile', '0 */8 * * *', [SearchApiJobs::class, 'reconcileMonitoringQuotas'], JobsService::LONG);
        // A captura grava, por pesquisa, a situação da última rodada (falha visível em Configurar publicações).
        $jobs->cron('searchApi.publications', '0 */2 * * *', [SearchApiJobs::class, 'capturePublications'], JobsService::LONG);
        // Aviso por e-mail aos Super Admins quando o JUS.BR ou o DJEN fica parado (só lê o banco; fila principal).
        $jobs->cron('searchApi.health.alert', '*/10 * * * *', [SearchApiJobs::class, 'alertSourceHealth']);
    }
}
