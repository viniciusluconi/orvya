<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\PlatformInvoice;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/**
 * Checkout da assinatura com dois processos de verdade. A contratação do escritório é serializada pela trava
 * `lock:subscription:<tenantId>` no Redis (SubscriptionService::withLock), não por RequestIntent: o segundo pedido
 * simultâneo recebe 409 SUBSCRIPTION_BUSY na hora, e só um cria cliente, assinatura e fatura no Asaas.
 */
class AssinaturaConcorrenciaTest extends TestCase
{
    use ConcorrenciaReal;
    use PlanosFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        $this->startServer();
    }

    protected function tearDown(): void
    {
        $this->stopServer();
        parent::tearDown();
    }

    public function test_dois_checkouts_simultaneos_criam_uma_assinatura_e_uma_fatura(): void
    {
        $t = $this->trial();
        $sub = $this->sub($t);
        // O teste segura a linha da assinatura: o primeiro checkout pega a trava do Redis e para ao gravar
        // PENDING_PAYMENT. Enquanto ele está parado dentro da operação, o segundo chega.
        $this->hold('SELECT id FROM "Subscription" WHERE id = ? FOR UPDATE', [$sub->id]);
        $this->fire($this->request($t['client'], 'POST', '/subscription/checkout', $this->corpo()), lockType: 'transactionid');
        $second = $this->request($t['client'], 'POST', '/subscription/checkout', $this->corpo());
        $this->fireFree($second);
        $busy = $this->awaitOne($second);
        $this->assertSame(409, $busy['status'], json_encode($busy['body']));
        $this->assertSame('SUBSCRIPTION_BUSY', $busy['body']['error']['code']);
        $this->assertSame(1, $this->blockedBehindHolder(), 'O segundo checkout não pode ficar esperando a assinatura.');
        $this->release();
        [$done] = $this->finish();
        $this->assertSame(200, $done['status'], json_encode($done['body']));
        $this->assertSame('PENDING_PAYMENT', $done['body']['subscription']['status']);
        $saved = $this->sub($t);
        $this->assertMatchesRegularExpression('/^sim_sub_/', (string) $saved->asaasSubscriptionId);
        $this->assertSame(1, PlatformInvoice::admin()->where('subscriptionId', $sub->id)->where('kind', 'SUBSCRIPTION')->count());
        $this->assertSame($done['body']['invoice']['id'], PlatformInvoice::admin()->where('subscriptionId', $sub->id)->value('id'));
        $this->assertSame(1, AuditLog::admin()->where('entityId', $sub->id)->where('action', 'subscription.checkout')->count());
        // Repetir depois do primeiro retoma a mesma contratação, sem outra fatura.
        $again = $t['client']->post('/subscription/checkout', $this->corpo());
        $again->assertOk();
        $this->assertSame($done['body']['invoice']['id'], $again->json('invoice.id'));
        $this->assertSame(1, PlatformInvoice::admin()->where('subscriptionId', $sub->id)->where('kind', 'SUBSCRIPTION')->count());
    }
}
