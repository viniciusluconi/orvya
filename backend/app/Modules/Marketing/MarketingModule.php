<?php

namespace App\Modules\Marketing;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/**
 * Medição de origem dos clientes, sem cookie e sem pixel: a origem que chega pela URL ao cadastro e ao checkout
 * ("TenantAttribution", "PlatformInvoice"."origin"), os marcos do funil, as visitas e os cliques do site somados por dia
 * ("SiteHitDaily") e o relatório de aquisição do Super Admin, com o gasto mensal por canal ("MarketingSpend").
 * Não é o módulo de aquisição removido em 10/11/2026: não há visitante com cookie, pixel nem script de terceiros.
 */
class MarketingModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $conversions = fn (): ConversionsService => $this->app->make(ConversionsService::class);
        $google = fn (): GoogleAdsConversions => $this->app->make(GoogleAdsConversions::class);
        // Conversions API da Meta: uma conversão por job, com novas tentativas (a Microsoft lê o arquivo).
        $jobs->register(ConversionsService::JOB, static fn (array $d) => $conversions()->deliverMeta((string) $d['id']));
        // Google Ads pela Data Manager API: a cada 10 minutos, envia o que já pode sair (6 horas depois do clique, com
        // espera crescente entre tentativas) e consulta o processamento do que foi aceito. No modo arquivo, não faz nada.
        $jobs->cron(GoogleAdsConversions::CRON, '*/10 * * * *', static fn () => $google()->run());
        // Fora da janela de 90 dias das plataformas, a pendente não sai mais.
        $jobs->cron('marketing.conversions.expire', '40 4 * * *', static fn () => $conversions()->expire());
        if ($this->app->runningInConsole()) {
            $this->commands([ConversionsCommand::class]);
        }
    }
}
