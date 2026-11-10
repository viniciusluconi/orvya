<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\Alert;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\WebhookEvent;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Baixa do Asaas com webhooks entregues ao mesmo tempo por processos de verdade (webhook-concurrency.api.test.ts). */
class AsaasConcorrenciaTest extends TestCase
{
    use AsaasFixtures {
        setUp as asaasSetUp;
        tearDown as asaasTearDown;
    }
    use ConcorrenciaReal;

    protected function setUp(): void
    {
        $this->asaasSetUp();
        $this->startServer();
    }

    protected function tearDown(): void
    {
        $this->stopServer();
        $this->asaasTearDown();
    }

    public function test_dois_webhooks_simultaneos_do_mesmo_pagamento_dao_uma_baixa_e_uma_tarifa(): void
    {
        $t = $this->tenantWithCharge();
        $token = 'synthetic-webhook-'.self::uid();
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeWebhookTokenHash' => Crypto::sha256($token)]);
        $paymentId = 'pay_cc_'.self::uid();
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-10-25T00:00:00Z'), 'description' => 'Pagamento '.self::uid(), 'value' => '100.00', 'categoryId' => $t['category']->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id, 'chargeExternalId' => $paymentId, 'chargeStatus' => 'PENDING']);
        $payment = ['id' => $paymentId, 'externalReference' => "entry:{$entry->id}", 'value' => 100, 'netValue' => 95, 'billingType' => 'PIX', 'dueDate' => '2026-10-25', 'paymentDate' => '2026-10-27'];
        $webhook = fn (string $event, string $status) => $this->request(null, 'POST', "/webhooks/asaas/tenant/{$t['tenant']->id}", ['id' => 'evt_cc_'.self::uid(), 'event' => $event, 'dateCreated' => '2026-10-27 10:00:00', 'payment' => $payment + ['status' => $status]], ["asaas-access-token: $token"]);
        // O teste segura o lançamento. O primeiro evento pega a trava consultiva do pagamento e para no FOR UPDATE
        // do lançamento; o segundo espera a trava consultiva do primeiro.
        $this->hold('SELECT id FROM "FinancialEntry" WHERE id = ? FOR UPDATE', [$entry->id]);
        $first = $this->fire($webhook('PAYMENT_CONFIRMED', 'CONFIRMED'), lockType: 'transactionid');
        $this->fire($webhook('PAYMENT_RECEIVED', 'RECEIVED'), blockedBy: $first, lockType: 'advisory');
        $this->release();
        $this->assertSame([200, 200], self::statuses($this->finish()));
        $this->eventually(fn () => WebhookEvent::admin()->where('tenantId', $t['tenant']->id)->where('paymentRef', $paymentId)->whereIn('status', ['RECEIVED', 'PROCESSING'])->doesntExist());
        $events = WebhookEvent::admin()->where('tenantId', $t['tenant']->id)->where('paymentRef', $paymentId)->get();
        $this->assertCount(2, $events);
        $this->assertSame(['PROCESSED', 'PROCESSED'], $events->pluck('status')->all());
        $fresh = FinancialEntry::admin()->findOrFail($entry->id);
        $this->assertTrue($fresh->settled);
        $this->assertSame('RECEIVED', $fresh->chargeStatus);
        $this->assertSame(1, FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('documentNumber', "asaas-fee:$paymentId")->count());
        $this->assertSame(1, Alert::admin()->where('tenantId', $t['tenant']->id)->where('category', 'FINANCIAL')->where('title', 'like', 'Boleto pago%')->count());
    }
}
