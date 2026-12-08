<?php

namespace App\Modules\Email;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/**
 * E-mail pela Mail API da Hostinger: leitura das devoluções na caixa de envio (`email.inbox.sync`, pelo webhook e a cada
 * 10 minutos de reserva) e a sincronização dos contatos com o Reach
 * (`email.reach.sync`, todo dia às 3h40). O envio em si continua na fila de e-mails do núcleo (MailService).
 */
class EmailModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(MailApiSettings::class);
    }

    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->register('email.inbox.sync', fn () => $this->app->make(InboxSync::class)->run());
        $jobs->cron('email.inbox.sweep', '*/10 * * * *', fn () => $this->app->make(InboxSync::class)->run());
        $jobs->cron('email.reach.sync', '40 3 * * *', fn () => $this->app->make(ReachSync::class)->run());
    }
}
