<?php

namespace App\Modules\Email;

use App\Core\Jobs\JobsService;
use App\Modules\Support\SupportChannels;
use Illuminate\Support\ServiceProvider;

/**
 * E-mail pela Mail API da Hostinger: leitura da caixa de envio (`email.inbox.sync`, pelo webhook e a cada 10 minutos de
 * reserva) para as devoluções e o atendimento por e-mail (canal EMAIL do Atendimento), e a sincronização dos contatos com o Reach
 * (`email.reach.sync`, todo dia às 3h40). O envio em si continua na fila de e-mails do núcleo (MailService).
 */
class EmailModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(MailApiSettings::class);
        $this->app->bind(EmailSupportInbound::class);
    }

    public function boot(): void
    {
        $this->app->make(SupportChannels::class)->register(EmailChannel::KEY, EmailChannel::class);
        $jobs = $this->app->make(JobsService::class);
        $jobs->register('email.inbox.sync', fn () => $this->app->make(InboxSync::class)->run());
        $jobs->cron('email.inbox.sweep', '*/10 * * * *', fn () => $this->app->make(InboxSync::class)->run());
        $jobs->cron('email.reach.sync', '40 3 * * *', fn () => $this->app->make(ReachSync::class)->run());
    }
}
