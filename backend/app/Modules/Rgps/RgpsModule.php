<?php

namespace App\Modules\Rgps;

use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/**
 * Jobs dos cálculos previdenciários: o cálculo pela Fábrica de Cálculos (`rgps.calculate`) e a leitura de documentos
 * (`rgps.reading`). Ambos rodam no contexto do escritório que pediu, com novas tentativas na falha passageira. A
 * varredura diária remove os documentos de leituras que não chegaram a rodar.
 */
class RgpsModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $calculations = fn (): RgpsCalculationsService => $this->app->make(RgpsCalculationsService::class);
        $tools = fn (): RgpsToolsService => $this->app->make(RgpsToolsService::class);
        // O RMI com descartes pode levar alguns minutos na Fábrica: prazo folgado, fora da fila longa.
        $jobs->register(RgpsCalculationsService::JOB, static fn (array $d, JobHandle $job) => $calculations()->process($d, $job), ['timeout' => 600]);
        $jobs->register(RgpsToolsService::READING_JOB, static fn (array $d, JobHandle $job) => $tools()->processReading($d, $job), ['timeout' => 420]);
        $jobs->cron(RgpsToolsService::SWEEP_JOB, '25 4 * * *', static fn () => $tools()->sweepReadings());
    }
}
