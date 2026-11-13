<?php

namespace Tests\Feature;

use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Models\WebhookEvent;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/** Rotas do Super Admin sem caso direto na suíte original: emissão avulsa, ações de fatura, troca de plano, régua e webhooks. */
class SubscriptionAdminTest extends TestCase
{
    use PlanosFixtures;

    public function test_emissao_avulsa_idempotente_e_valida_vencimento(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $body = ['operationId' => (string) Str::uuid(), 'tenantId' => $t['tenant']->id, 'value' => '150.50', 'dueDate' => B::addDaysIso(B::todaySP(), 3), 'description' => 'Serviço avulso', 'billingType' => 'PIX'];
        $sa->post('/superadmin/invoices', ['dueDate' => '2020-01-01'] + $body)->assertStatus(422);
        $created = $sa->post('/superadmin/invoices', $body);
        $created->assertStatus(201);
        $this->assertSame('ISSUED', $created->json('issuanceStatus'));
        $this->assertSame('150.50', $created->json('value'));
        $this->assertSame('MANUAL', $created->json('kind'));
        $this->assertSame("manual_{$body['operationId']}", $created->json('id'));
        $again = $sa->post('/superadmin/invoices', $body);
        $again->assertStatus(201);
        $this->assertSame($created->json('id'), $again->json('id'));
        $this->assertSame(1, PlatformInvoice::admin()->where('id', $created->json('id'))->count());
        $changed = $sa->post('/superadmin/invoices', ['value' => '999.00'] + $body);
        $changed->assertStatus(409);
        $this->assertSame('ISSUANCE_INTENT_CHANGED', $changed->json('error.code'));
    }

    public function test_acoes_de_fatura_reenvio_vencimento_sincronia_e_cancelamento(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $next = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('status', 'PENDING')->firstOrFail();
        $sa->post("/superadmin/invoices/{$next->id}/resend", ['to' => ['destino@teste.local']])->assertStatus(204);
        $this->assertSame(1, OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'invoice-resend')->where('to', 'destino@teste.local')->count());
        $sa->post("/superadmin/invoices/{$next->id}/due-date", ['dueDate' => '2020-01-01'])->assertStatus(422);
        $due = B::addDaysIso(B::todaySP(), 40);
        $moved = $sa->post("/superadmin/invoices/{$next->id}/due-date", ['dueDate' => $due]);
        $moved->assertOk();
        $this->assertSame($due, substr($moved->json('dueDate'), 0, 10));
        $sa->get("/superadmin/invoices/{$next->id}/pix")->assertOk();
        $sync = $sa->post("/superadmin/invoices/{$next->id}/sync");
        $sync->assertOk();
        $this->assertSame('PENDING', $sync->json('status'));
        $sa->post("/superadmin/invoices/{$next->id}/cancel", [])->assertStatus(422);
        $cancel = $sa->post("/superadmin/invoices/{$next->id}/cancel", ['reason' => 'Erro de emissão']);
        $cancel->assertOk();
        $this->assertSame('CANCELED', $cancel->json('status'));
        $this->assertTrue($this->gateway()->getPayment($next->asaasPaymentId)['deleted']);
        $again = $sa->post("/superadmin/invoices/{$next->id}/cancel", ['reason' => 'Repetido']);
        $again->assertStatus(409);
        $this->assertSame('INVOICE_NOT_OPEN', $again->json('error.code'));
        $sa->get('/superadmin/invoices/nao-existe')->assertStatus(404);
    }

    public function test_estorno_total_em_centavos_e_valor_acima_do_restante(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '219.01', 'reason' => 'Acima'])->assertStatus(422);
        $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '0.00', 'reason' => 'Zero'])->assertStatus(422);
        $partial = $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '139.00', 'reason' => 'Parcial']);
        $partial->assertOk();
        $this->assertSame('139.00', $partial->json('refundedValue'));
        $full = $sa->post("/superadmin/invoices/{$t['first']}/refund", ['reason' => 'Restante']);
        $full->assertOk();
        $this->assertSame('REFUNDED', $full->json('status'));
        $this->assertSame('219.00', $full->json('refundedValue'));
    }

    public function test_troca_de_plano_pelo_admin_agenda_e_cancela_agendamento(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $id = $this->sub($t)->id;
        $body = ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY', 'when' => 'NEXT_RENEWAL'];
        $preview = $sa->post("/superadmin/subscriptions/$id/change-plan/preview", $body);
        $preview->assertOk();
        $this->assertSame('NEXT_RENEWAL', $preview->json('when'));
        $ok = $sa->post("/superadmin/subscriptions/$id/change-plan", $body + ['quoteToken' => $preview->json('quoteToken')]);
        $ok->assertOk();
        $this->assertTrue($ok->json('scheduled'));
        $this->assertSame('ESSENCIAL', $ok->json('subscription.pendingPlan.code'));
        $del = $sa->del("/superadmin/subscriptions/$id/scheduled-change");
        $del->assertOk();
        $this->assertNull($del->json('pendingPlan'));
        $sa->del("/superadmin/subscriptions/$id/scheduled-change")->assertStatus(404);
    }

    public function test_cancelamento_imediato_reativacao_e_alias_undo_cancel(): void
    {
        $t = $this->ativo();
        $t['client']->post('/subscription/cancel', ['reason' => 'Custo'])->assertOk();
        $undo = $t['client']->post('/subscription/undo-cancel');
        $undo->assertOk();
        $this->assertNull($undo->json('cancelAt'));
        $sa = $t['sa']['client'];
        $id = $this->sub($t)->id;
        $canceled = $sa->post("/superadmin/subscriptions/$id/cancel", ['when' => 'NOW', 'reason' => 'Pedido do cliente']);
        $canceled->assertOk();
        $this->assertSame('CANCELED', $canceled->json('status'));
        $this->assertSame('CANCELED', $this->tenantRow($t)->status);
        $this->assertSame('ALREADY_CANCELED', $sa->post("/superadmin/subscriptions/$id/cancel", ['when' => 'NOW', 'reason' => 'x'])->json('error.code'));
        $reactivated = $sa->post("/superadmin/subscriptions/$id/reactivate", ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY']);
        $reactivated->assertOk();
        $this->assertSame('ACTIVE', $reactivated->json('status'));
        $this->assertSame('ESSENCIAL', $reactivated->json('plan.code'));
        $this->assertSame('ACTIVE', $this->tenantRow($t)->status);
    }

    public function test_forma_de_pagamento_sincronia_previa_e_retomada(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $id = $this->sub($t)->id;
        $this->assertSame('BOLETO', $sa->post("/superadmin/subscriptions/$id/billing-type", ['billingType' => 'BOLETO'])->assertOk()->json('billingType'));
        $this->assertSame('ACTIVE', $sa->post("/superadmin/subscriptions/$id/sync")->assertOk()->json('status'));

        $p = $this->trial();
        $sub = $this->sub($p)->id;
        $preview = $sa->post("/superadmin/subscriptions/$sub/checkout/preview", ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY']);
        $preview->assertOk();
        $this->assertSame('219.00', $preview->json('value'));
        $co = $sa->post("/superadmin/subscriptions/$sub/checkout", $this->corpo());
        $co->assertOk();
        $this->assertTrue($co->json('emailQueued'));
        $retry = $sa->post("/superadmin/subscriptions/$sub/retry-checkout");
        $retry->assertOk();
        $this->assertSame($co->json('invoice.id'), $retry->json('invoice.id'));
        $this->assertSame('NO_PENDING_CHECKOUT', $sa->post("/superadmin/subscriptions/$id/retry-checkout")->json('error.code'));
    }

    public function test_politica_e_listas_da_regua_e_conciliacao(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $saved = $sa->put('/superadmin/dunning/policy', ['overdueNoticeDays' => [2, 6], 'suspendAfterDays' => 20, 'cancelAfterDays' => 60]);
        $saved->assertOk();
        $this->assertSame([2, 6], $saved->json('overdueNoticeDays'));
        $this->assertSame([], $saved->json('reminderBeforeDueDays'));
        $sa->put('/superadmin/dunning/policy', ['overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60])->assertOk();
        $sa->post('/superadmin/dunning/nao-existe/pause', ['days' => 3, 'reason' => 'Teste'])->assertStatus(404);
        $sa->post('/superadmin/dunning/nao-existe/pause', ['days' => 99, 'reason' => 'Teste'])->assertStatus(422);

        $run = ReconciliationRun::admin()->create(['scope' => 'PLATFORM', 'status' => 'DONE', 'finishedAt' => Carbon::now(), 'totals' => ['open' => 2]]);
        $item = ReconciliationItem::admin()->create(['runId' => $run->id, 'type' => 'SUBSCRIPTION_MISMATCH', 'localRef' => 'x', 'status' => 'OPEN']);
        $other = ReconciliationItem::admin()->create(['runId' => $run->id, 'type' => 'UNKNOWN_STATUS', 'localRef' => 'y', 'status' => 'OPEN']);
        $list = $sa->get("/superadmin/billing/reconciliation/items?runId={$run->id}");
        $list->assertOk();
        $this->assertSame(2, $list->json('total'));
        $this->assertSame('CANNOT_APPLY', $sa->post("/superadmin/billing/reconciliation/items/{$item->id}/resolve", ['action' => 'APPLY_REMOTE'])->json('error.code'));
        $resolved = $sa->post("/superadmin/billing/reconciliation/items/{$item->id}/resolve", ['action' => 'IGNORE', 'note' => 'Conferido']);
        $resolved->assertOk();
        $this->assertSame('IGNORED', $resolved->json('status'));
        $this->assertSame('ALREADY_RESOLVED', $sa->post("/superadmin/billing/reconciliation/items/{$item->id}/resolve", ['action' => 'IGNORE'])->json('error.code'));
        $this->assertSame(1, ReconciliationRun::admin()->findOrFail($run->id)->totals['open']);
        $sa->post('/superadmin/billing/reconciliation/items/nao-existe/resolve', ['action' => 'IGNORE'])->assertStatus(404);
        $this->assertSame('OPEN', $other->fresh()->status);
    }

    public function test_webhooks_reprocessamento_e_flags_de_plataforma(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $done = WebhookEvent::admin()->where('tenantId', $t['tenant']->id)->where('status', 'PROCESSED')->first()
            ?? WebhookEvent::admin()->where('status', 'PROCESSED')->firstOrFail();
        $this->assertSame('ALREADY_PROCESSED', $sa->post("/superadmin/billing/webhook-events/{$done->id}/reprocess")->json('error.code'));
        $sa->post('/superadmin/billing/webhook-events/nao-existe/reprocess')->assertStatus(404);
        $failed = WebhookEvent::admin()->create(['provider' => 'SYNTHETIC', 'externalId' => 'evt_'.self::uid(), 'scope' => 'PLATFORM', 'eventType' => 'SUBSCRIPTION_UPDATED', 'tenantId' => $t['tenant']->id, 'status' => 'FAILED', 'payload' => ['subscription' => ['id' => 'nao-existe']]]);
        $bulk = $sa->post('/superadmin/billing/webhook-events/reprocess-failed', ['tenantId' => $t['tenant']->id]);
        $bulk->assertOk();
        $this->assertSame(1, $bulk->json('queued'));
        $this->assertSame(0, $bulk->json('remaining'));
        $this->assertNotSame('FAILED', $failed->fresh()->status);
        $sa->post('/superadmin/billing/asaas/remove-backoff')->assertStatus(204);

        $sup = $this->createSuperAdmin('SUPPORT')['client'];
        $sup->get('/superadmin/subscriptions')->assertOk();
        $sup->post("/superadmin/subscriptions/{$this->sub($t)->id}/cancel", ['reason' => 'x'])->assertStatus(403);
        $sup->put('/superadmin/dunning/policy', [])->assertStatus(403);
        $this->addMember($t['tenant']->id, 'COLLABORATOR')['client']->get('/subscription')->assertStatus(403);
        $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS'])['client']->get('/superadmin/subscriptions')->assertStatus(403);
    }
}
