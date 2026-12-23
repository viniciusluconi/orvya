<?php

namespace Tests\Feature;

use App\Models\ReconciliationItem;
use App\Models\Subscription;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Divergência aberta pelos eventos da assinatura. */
class FaturaPlataformaDivergenciaTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_assinatura_inativada_no_provedor_abre_uma_divergencia_so(): void
    {
        $t = $this->ativo();
        Subscription::admin()->where('tenantId', $t['tenant']->id)->update(['lastAsaasOpAt' => Carbon::now()->subHour()]);
        $remote = $this->gateway()->getSubscription($this->sub($t)->asaasSubscriptionId);
        foreach (['SUBSCRIPTION_INACTIVATED', 'SUBSCRIPTION_DELETED'] as $tipo) {
            app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => $tipo, 'subscription' => $remote]], ['inline' => 'await']);
        }
        $this->assertSame(1, ReconciliationItem::admin()->where('tenantId', $t['tenant']->id)->where('status', 'OPEN')->count());
    }
}
