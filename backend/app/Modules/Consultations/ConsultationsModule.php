<?php

namespace App\Modules\Consultations;

use App\Core\Jobs\JobsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\ServiceProvider;

/** Rotina do aviso de atendimento "Aguardando o cliente" há mais dias que o limite do escritório. */
class ConsultationsModule extends ServiceProvider
{
    public function boot(): void
    {
        $this->app->make(JobsService::class)->cron(ConsultationWaitAlerts::CRON, ConsultationWaitAlerts::CRON_PATTERN, fn (array $d = []) => $this->app->make(ConsultationWaitAlerts::class)
            ->run(! empty($d['now']) ? Carbon::parse($d['now']) : null, $d['tenantId'] ?? null));
    }
}
