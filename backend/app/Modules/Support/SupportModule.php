<?php

namespace App\Modules\Support;

use App\Core\Jobs\JobsService;
use App\Modules\Support\Outreach\OutreachService;
use Illuminate\Support\ServiceProvider;

/**
 * Núcleo do atendimento: o registro dos canais (os módulos de canal registram os seus no boot; hoje, só o WhatsApp), a
 * resposta às mensagens recebidas (`support.answer`, pela fila), as mensagens automáticas (`support.outreach`, a cada
 * 10 min, e as boas-vindas em `support.outreach.welcome`) e a retenção diária (`support.prune`).
 */
class SupportModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(SupportChannels::class);
    }

    /** O canal das caixas de website (o widget) é do próprio núcleo. */
    private function registerWebsite(): void
    {
        $this->app->make(SupportChannels::class)->register(Inbox\WebsiteChannel::KEY, Inbox\WebsiteChannel::class);
    }

    public function boot(): void
    {
        $this->registerWebsite();
        $jobs = $this->app->make(JobsService::class);
        $answering = fn (): SupportAnsweringService => $this->app->make(SupportAnsweringService::class);
        $retention = fn (): SupportRetentionService => $this->app->make(SupportRetentionService::class);
        $jobs->register('support.answer', static fn (array $d) => $answering()->answer((string) $d['messageId']));
        // Push das mensagens recebidas no app do iPhone de quem atende.
        $jobs->register(SupportPush::JOB, fn (array $d) => $this->app->make(SupportPush::class)->sendJob($d));
        $jobs->register(Inbox\WidgetPush::JOB, fn (array $d) => $this->app->make(Inbox\WidgetPush::class)->sendJob($d));
        // Aviso a quem foi @mencionado numa nota interna (e-mail e push no app do iPhone).
        $jobs->register(SupportOrganizer::JOB_MENTION, fn (array $d) => $this->app->make(SupportOrganizer::class)->mentionJob($d));
        $jobs->cron('support.prune', '40 3 * * *', static fn () => $retention()->prune());
        // Mensagens automáticas (jornadas de conta, cobrança e marketing), só no horário de envio; e as boas-vindas logo
        // depois do aceite no app.
        $outreach = fn (): OutreachService => $this->app->make(OutreachService::class);
        $jobs->cron(OutreachService::CRON, '*/10 * * * *', static fn () => $outreach()->run());
        $jobs->register(OutreachService::JOB_WELCOME, static fn (array $d) => $outreach()->welcomeNow((string) $d['userId']));
    }
}
