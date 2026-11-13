<?php

namespace App\Modules\WhatsApp;

use App\Core\Jobs\JobsService;
use App\Models\SupportMessage;
use App\Modules\Support\SupportChannels;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\ServiceProvider;
use Throwable;

/**
 * Canal WhatsApp do atendimento: registra o canal no núcleo, baixa os arquivos recebidos (`whatsapp.media.fetch`, na
 * hora, porque a Meta só os guarda por 7 dias) e sincroniza de hora em hora modelos, números e situação da conta
 * (`whatsapp.sync`, também sem webhook).
 */
class WhatsAppModule extends ServiceProvider
{
    public function boot(): void
    {
        $this->app->make(SupportChannels::class)->register(WhatsAppChannel::KEY, WhatsAppChannel::class);
        $jobs = $this->app->make(JobsService::class);
        $channel = fn (): WhatsAppChannel => $this->app->make(WhatsAppChannel::class);
        $jobs->register('whatsapp.media.fetch', static function (array $d) use ($channel) {
            $m = SupportMessage::admin()->where('id', (string) ($d['messageId'] ?? ''))->first();

            return $m ? $channel()->fetchMedia($m, true) !== [] : false;
        });
        $jobs->cron('whatsapp.sync', '17 * * * *', function () {
            $settings = $this->app->make(WhatsAppSettings::class);
            if (! $settings->configured()) {
                return 'SKIPPED';
            }
            try {
                $this->app->make(WhatsAppIntegrationService::class)->refreshSnapshot();
                $this->app->make(WhatsAppTemplatesService::class)->sync();
            } catch (Throwable $e) {
                Log::warning('WhatsApp: sincronização de hora em hora falhou', ['error' => $e->getMessage()]);

                return 'FAILED';
            }

            return 'DONE';
        });
    }
}
