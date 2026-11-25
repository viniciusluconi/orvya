<?php

namespace App\Modules\AiAnalysis;

use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/**
 * Análise com IA dos escritórios, fase 1 (docs/modulos/analise-ia.md): o pedido grava a análise e enfileira
 * `aiAnalysis.run` na fila própria `orvya-ai` (supervisor `ai` do Horizon), que chama o modelo e grava o resultado.
 */
class AiAnalysisModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $runner = fn (): AiAnalysisRunner => $this->app->make(AiAnalysisRunner::class);
        $jobs->register(AiAnalysisRunner::JOB, static fn (array $d, JobHandle $job) => $runner()->run((string) $d['analysisId'], $job), ['queue' => JobsService::AI_QUEUE, 'timeout' => AiAnalysisRunner::JOB_TIMEOUT]);
    }
}
