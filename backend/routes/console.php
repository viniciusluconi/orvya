<?php

use App\Core\Jobs\JobsService;
use Illuminate\Support\Facades\Schedule;

// Um despachante por minuto enfileira os crons devidos, inclusive a ocorrência perdida durante uma parada do
// scheduler (como os repeatable jobs do BullMQ). A reivindicação de cada ocorrência é atômica no Redis, então
// mais de um scheduler não duplica; onOneServer só evita trabalho repetido. Ver JobsService::dispatchDueCrons.
Schedule::call(fn () => app(JobsService::class)->dispatchDueCrons())
    ->name('orvya:crons')
    ->everyMinute()
    ->onOneServer();

// Cron com segundos (`*/30 * * * * *`, checagens HTTP do Ops): sem recuperação, a próxima ocorrência vem em 30 s.
foreach (app(JobsService::class)->listCrons() as $cron) {
    if (preg_match('/^\*\/30 \* \* \* \* \*$/', $cron['pattern'])) {
        Schedule::call(fn () => app(JobsService::class)->enqueueCron($cron['name']))
            ->name('orvya:'.$cron['name'])
            ->timezone(JobsService::CRON_TZ)
            ->everyThirtySeconds()
            ->onOneServer();
    }
}
