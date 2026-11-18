<?php

namespace App\Modules\Marketing;

use Illuminate\Support\ServiceProvider;

/**
 * Medição de origem dos clientes, sem cookie e sem pixel: a origem que chega pela URL ao cadastro e ao checkout
 * ("TenantAttribution", "PlatformInvoice"."origin"), os marcos do funil, as visitas e os cliques do site somados por dia
 * ("SiteHitDaily") e o relatório de aquisição do Super Admin, com o gasto mensal por canal ("MarketingSpend").
 * Não é o módulo de aquisição removido em 10/11/2026: não há visitante com cookie, pixel nem script de terceiros.
 */
class MarketingModule extends ServiceProvider
{
    public function boot(): void {}
}
