<?php

namespace Tests\Feature\Review;

use App\Models\Alert;
use App\Models\Bill;
use App\Models\Expense;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Models\WebhookEvent;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\ReconcileService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Tests\Feature\AsaasFixtures;
use Tests\Feature\PlanosFixtures;
use Tests\TestCase;

require_once __DIR__.'/../PlanosFixtures.php';

/**
 * Revisão funcional (área WHK): webhooks Asaas/Efí, cobranças dos escritórios e assinatura da plataforma.
 * Cada teste documenta o comportamento esperado pelo original (apps/api) ou um defeito comprovado.
 */
class WebhooksReviewTest extends TestCase
{
    use AsaasFixtures;
    use PlanosFixtures;

    private const TOKEN = 'orvya-synthetic-webhook-token-for-tests-only';

    /** "aaaa-mm-dd hh:mm:ss" em Brasília, como o `dateCreated` do Asaas. */
    private static function br(int $minutes): string
    {
        return Carbon::now('America/Sao_Paulo')->addMinutes($minutes)->format('Y-m-d H:i:s');
    }

    private function tenantEvent(array $t, string $event, array $payment, string $date): array
    {
        return app(WebhooksService::class)->ingest(
            ['scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'payload' => ['id' => 'evt_rev_'.self::uid(), 'event' => $event, 'dateCreated' => $date, 'payment' => $payment]],
            ['inline' => 'await'],
        );
    }

    private function platformEvent(string $event, array $payment, string $date): WebhookEvent
    {
        $r = app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_rev_'.self::uid(), 'event' => $event, 'dateCreated' => $date, 'payment' => $payment]], ['inline' => 'await']);

        return WebhookEvent::admin()->findOrFail($r['id']);
    }

    /** Fatura com retenção (5%), dois honorários e uma despesa, cobrada pelo gateway simulado. */
    private function billWithCharge(): array
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t, ['settings' => ['registerFees' => false]]);
        $tid = $t['tenant']->id;
        $bill = Bill::admin()->create(['tenantId' => $tid, 'number' => random_int(1, 1000000), 'clientId' => $t['contact']->id, 'issueDate' => Carbon::now(), 'dueDate' => Carbon::now()->addDays(3)->startOfDay(), 'grossValue' => '1000.00', 'taxes' => ['taxableBase' => '1000.00', 'totalRetained' => '50.00'], 'netValue' => '950.00', 'status' => 'OPEN', 'entryId' => $t['entry']->id]);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['billId' => $bill->id, 'value' => '950.00']);
        $h1 = Honorary::admin()->create(['tenantId' => $tid, 'kind' => 'FIXED', 'description' => 'REV-H1', 'value' => '10.10', 'clientId' => $t['contact']->id, 'responsibleId' => $t['user']->id, 'billId' => $bill->id, 'status' => 'BILLED']);
        $h2 = Honorary::admin()->create(['tenantId' => $tid, 'kind' => 'FIXED', 'description' => 'REV-H2', 'value' => '989.90', 'clientId' => $t['contact']->id, 'responsibleId' => $t['user']->id, 'billId' => $bill->id, 'status' => 'BILLED']);
        $ex = Expense::admin()->create(['tenantId' => $tid, 'kind' => 'CLIENT_EXPENSE', 'date' => '2026-10-10', 'value' => '50.00', 'description' => 'REV-custas', 'clientId' => $t['contact']->id, 'responsibleId' => $t['user']->id, 'billId' => $bill->id, 'status' => 'BILLED']);
        $ch = $t['client']->post("/financial/bills/{$bill->id}/charge", ['billingType' => 'PIX'])->assertStatus(201);

        return $t + ['bill' => $bill, 'h1' => $h1, 'h2' => $h2, 'expense' => $ex, 'paymentId' => $ch->json('chargeExternalId')];
    }

    // ------------------------------------------------------------------ escritório: fatura com retenção

    public function test_fatura_paga_estorno_e_exclusao_tardia_seguem_o_original(): void
    {
        $t = $this->billWithCharge();
        $t['client']->post("/financial/bills/{$t['bill']->id}/charge/simulate-payment", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(200);
        $bill = Bill::admin()->findOrFail($t['bill']->id);
        $this->assertSame('PAID', $bill->status);
        $this->assertSame('REIMBURSED', Expense::admin()->findOrFail($t['expense']->id)->status);
        $h1 = Honorary::admin()->findOrFail($t['h1']->id);
        $this->assertSame('RECEIVED', $h1->status);
        // Original (tenant-asaas.service.ts:682): (10.10 * 0.95).toFixed(2) = "9.59".
        // Laravel: centavos com arredondamento metade-para-cima = "9.60" (mesma regra da baixa manual em bills.service.ts:291).
        $this->assertSame('9.60', number_format((float) (string) $h1->receivedValue, 2, '.', ''));

        $payment = ['id' => $t['paymentId'], 'status' => 'DELETED', 'value' => 950, 'billingType' => 'PIX', 'dueDate' => $bill->dueDate->format('Y-m-d'), 'externalReference' => "bill:{$bill->id}"];
        // PAYMENT_DELETED depois de pago: obsoleto, nada muda.
        $del = $this->tenantEvent($t, 'PAYMENT_DELETED', $payment, self::br(5));
        $this->assertSame('IGNORED_STALE', WebhookEvent::admin()->findOrFail($del['id'])->status);
        $this->assertSame('PAID', Bill::admin()->findOrFail($bill->id)->status);

        // Baixa em dinheiro desfeita: reabre fatura, honorários e despesas.
        $undo = $this->tenantEvent($t, 'PAYMENT_RECEIVED_IN_CASH_UNDONE', ['status' => 'PENDING'] + $payment, self::br(10));
        $this->assertSame('PROCESSED', WebhookEvent::admin()->findOrFail($undo['id'])->status);
        $bill = Bill::admin()->findOrFail($bill->id);
        $this->assertSame('OPEN', $bill->status);
        $this->assertNull($bill->paidAt);
        $this->assertSame('PENDING', $bill->chargeStatus);
        $this->assertSame('BILLED', Honorary::admin()->findOrFail($t['h1']->id)->status);
        $this->assertNull(Honorary::admin()->findOrFail($t['h1']->id)->receivedValue);
        $this->assertSame('BILLED', Expense::admin()->findOrFail($t['expense']->id)->status);
        $this->assertFalse(FinancialEntry::admin()->findOrFail($t['entry']->id)->settled);
    }

    // ------------------------------------------------------------------ escritório: CONFIRMED → RECEIVED (defeito herdado)

    /** REV-007: confirmado e depois recebido grava RECEIVED, e a conciliação não "corrige" o mesmo pagamento todo dia. */
    public function test_rev007_confirmado_depois_recebido_grava_recebido_e_conciliacao_converge(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t, ['settings' => ['registerFees' => false]]);
        $entryId = $t['entry']->id;
        $pid = $t['client']->post("/financial/entries/$entryId/charge", ['billingType' => 'UNDEFINED'])->assertStatus(201)->json('chargeExternalId');
        $t['client']->post("/financial/entries/$entryId/charge/simulate-payment", ['event' => 'PAYMENT_CONFIRMED'])->assertStatus(200);
        $t['client']->post("/financial/entries/$entryId/charge/simulate-payment", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(200);
        $e = FinancialEntry::admin()->findOrFail($entryId);
        $this->assertTrue($e->settled);
        $this->assertSame('RECEIVED', $e->chargeStatus);
        // A baixa não se repete: uma única entrada liquidada, sem tarifa nem alerta duplicados.
        $this->assertSame(0, FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('documentNumber', "asaas-fee:$pid")->count());

        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        $svc = app(ReconcileService::class);
        $r1 = $svc->start('TENANTS');
        $r2 = $svc->start('TENANTS');
        $items = ReconciliationItem::admin()->whereIn('runId', [$r1->id, $r2->id])->where('asaasPaymentId', $pid)->get();
        $this->assertCount(0, $items);
        $this->assertSame('RECEIVED', FinancialEntry::admin()->findOrFail($entryId)->chargeStatus);
    }

    // ------------------------------------------------------------------ plataforma

    public function test_plataforma_confirmado_depois_recebido_um_unico_email_e_exclusao_tardia_ignorada(): void
    {
        $t = $this->trial();
        $co = $t['client']->post('/subscription/checkout', $this->corpo('PROFISSIONAL', 'MONTHLY', 'CREDIT_CARD'));
        $co->assertOk();
        $invId = $co->json('invoice.id');
        $sa = $this->createSuperAdmin();
        $sa['client']->post("/superadmin/invoices/$invId/simulate", ['event' => 'PAYMENT_CONFIRMED'])->assertStatus(202);
        $this->assertSame('CONFIRMED', PlatformInvoice::admin()->findOrFail($invId)->status);
        $this->assertSame('ACTIVE', $this->sub($t)->status);
        $sa['client']->post("/superadmin/invoices/$invId/simulate", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(202);
        $inv = PlatformInvoice::admin()->findOrFail($invId);
        $this->assertSame('RECEIVED', $inv->status);
        $this->assertSame(1, OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'invoice-paid')->where('to', $t['email'])->count());

        $payment = ['id' => $inv->asaasPaymentId, 'status' => 'DELETED', 'value' => (float) (string) $inv->value, 'billingType' => 'CREDIT_CARD', 'dueDate' => $inv->dueDate->format('Y-m-d'), 'externalReference' => "sub:{$this->sub($t)->id}"];
        $this->assertSame('IGNORED_STALE', $this->platformEvent('PAYMENT_DELETED', $payment, self::br(30))->status);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($invId)->status);

        $refund = $this->platformEvent('PAYMENT_REFUNDED', ['status' => 'REFUNDED'] + $payment, self::br(40));
        $this->assertSame('PROCESSED', $refund->status);
        $inv = PlatformInvoice::admin()->findOrFail($invId);
        $this->assertSame('REFUNDED', $inv->status);
        $this->assertSame(number_format((float) (string) $inv->value, 2, '.', ''), number_format((float) (string) $inv->refundedValue, 2, '.', ''));
        // Como no original: o estorno total não revoga a assinatura nem o período pago.
        $this->assertSame('ACTIVE', $this->sub($t)->status);
    }

    // ------------------------------------------------------------------ HTTP: corpo form-urlencoded

    /** REV-021: em /webhooks o formulário é lido como `urlencoded({ extended: false })` do original: sem aninhar colchetes. */
    public function test_rev021_webhook_form_urlencoded_mantem_a_chave_literal(): void
    {
        $id = 'evt_rev_form_'.self::uid();
        $body = http_build_query(['id' => $id, 'event' => 'PAYMENT_CHECKOUT_VIEWED', 'payment' => ['id' => 'pay_rev_'.self::uid(), 'status' => 'PENDING']]);
        $r = $this->call('POST', '/api/v1/webhooks/asaas/platform', [], [], [], ['CONTENT_TYPE' => 'application/x-www-form-urlencoded', 'HTTP_ACCEPT' => 'application/json', 'HTTP_ASAAS_ACCESS_TOKEN' => self::TOKEN], $body);
        $r->assertStatus(200);
        $e = WebhookEvent::admin()->where('externalId', $id)->firstOrFail();
        $this->assertArrayNotHasKey('payment', $e->payload);
        $this->assertArrayHasKey('payment[id]', $e->payload);
    }

    // ------------------------------------------------------------------ concorrência real (dois processos)

    public function test_dois_recebimentos_simultaneos_do_mesmo_pagamento_geram_uma_tarifa(): void
    {
        if (! function_exists('pcntl_fork')) {
            $this->markTestSkipped('pcntl indisponível');
        }
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $entryId = $t['entry']->id;
        $pid = $t['client']->post("/financial/entries/$entryId/charge", ['billingType' => 'PIX'])->assertStatus(201)->json('chargeExternalId');
        $payment = ['id' => $pid, 'status' => 'RECEIVED', 'value' => 1500, 'netValue' => 1470.15, 'billingType' => 'PIX', 'dueDate' => self::addDays(self::todaySP(), 5), 'paymentDate' => self::todaySP(), 'externalReference' => "entry:$entryId"];
        $svc = app(WebhooksService::class);
        $ids = [];
        foreach (['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'] as $i => $ev) {
            $ids[] = $svc->ingest(['scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'payload' => ['id' => "evt_rev_conc_{$i}_".self::uid(), 'event' => $ev, 'dateCreated' => self::br(1), 'payment' => $payment]], ['inline' => false])['id'];
        }
        DB::disconnect('pgsql');
        DB::disconnect('admin');
        $start = microtime(true) + 1.0;
        $children = [];
        foreach ($ids as $id) {
            $child = pcntl_fork();
            if ($child === 0) {
                DB::purge('pgsql');
                DB::purge('admin');
                Redis::purge();
                while (microtime(true) < $start) {
                    usleep(500);
                }
                try {
                    app(WebhooksService::class)->process($id);
                } catch (\Throwable) {
                }
                posix_kill(posix_getpid(), SIGKILL);
            }
            $children[] = $child;
        }
        foreach ($children as $c) {
            pcntl_waitpid($c, $status);
        }
        DB::purge('pgsql');
        DB::purge('admin');
        $statuses = WebhookEvent::admin()->whereIn('id', $ids)->pluck('status')->all();
        $this->assertEqualsCanonicalizing(['PROCESSED', 'PROCESSED', 'PROCESSED'], $statuses);
        $this->assertSame(1, FinancialEntry::admin()->where('tenantId', $t['tenant']->id)->where('documentNumber', "asaas-fee:$pid")->count());
        $this->assertTrue(FinancialEntry::admin()->findOrFail($entryId)->settled);
        // Um único alerta "Boleto pago" para os três eventos concorrentes.
        $this->assertSame(1, Alert::admin()->where('tenantId', $t['tenant']->id)->where('title', 'like', 'Boleto pago%')->count());
    }

    public function test_plataforma_confirmado_atrasado_depois_de_recebido_e_obsoleto(): void
    {
        $t = $this->trial();
        $co = $t['client']->post('/subscription/checkout', $this->corpo('PROFISSIONAL', 'MONTHLY', 'PIX'));
        $co->assertOk();
        $invId = $co->json('invoice.id');
        $sa = $this->createSuperAdmin();
        $sa['client']->post("/superadmin/invoices/$invId/simulate", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(202);
        $inv = PlatformInvoice::admin()->findOrFail($invId);
        $payment = ['id' => $inv->asaasPaymentId, 'status' => 'CONFIRMED', 'value' => (float) (string) $inv->value, 'billingType' => 'PIX', 'dueDate' => $inv->dueDate->format('Y-m-d'), 'externalReference' => "sub:{$this->sub($t)->id}", 'confirmedDate' => self::todaySP()];
        $this->assertSame('IGNORED_STALE', $this->platformEvent('PAYMENT_CONFIRMED', $payment, self::br(30))->status);
        $this->assertSame('RECEIVED', PlatformInvoice::admin()->findOrFail($invId)->status);
        $this->assertSame(1, OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'invoice-paid')->where('to', $t['email'])->count());
    }
}
