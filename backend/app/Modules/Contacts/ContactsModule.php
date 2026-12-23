<?php

namespace App\Modules\Contacts;

use App\Core\Jobs\JobsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\ServiceProvider;

/** Rotina dos avisos ao cliente cadastrados na aba Notificações do contato. */
class ContactsModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        // Uma rodada por dia, de manhã: um e-mail por cadastro quando há novidade desde o último envio.
        $jobs->cron(ContactNotifications::CRON, ContactNotifications::CRON_PATTERN, fn (array $d = []) => $this->app->make(ContactNotifications::class)
            ->run(! empty($d['now']) ? Carbon::parse($d['now']) : null, $d['tenantId'] ?? null, false));
        if ($this->app->runningInConsole()) {
            $this->commands([ContactNotificationsCommand::class, SwappedPartyDocumentsCommand::class]);
        }
    }
}
