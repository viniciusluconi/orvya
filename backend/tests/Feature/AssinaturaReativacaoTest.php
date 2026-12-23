<?php

namespace Tests\Feature;

use App\Models\PlatformInvoice;
use App\Modules\Plans\PlansService;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\SubscriptionService;
use Tests\TestCase;

require_once __DIR__.'/AssinaturaFixtures.php';

/** Cancelar e desfazer o cancelamento da assinatura do Orvya. */
class AssinaturaReativacaoTest extends TestCase
{
    use AssinaturaFixtures;

    private function cancelarEReativar(array $t): void
    {
        $t['client']->post('/subscription/cancel', ['reason' => 'Teste'])->assertOk();
        $t['client']->post('/subscription/reactivate')->assertOk();
    }

    /** O provedor gera a próxima cobrança com o valor da recorrência; paga, ela renova o período. */
    private function renovar(array $t): PlatformInvoice
    {
        $s = $this->sub($t);
        $remota = $this->remota($t);
        $p = $this->gateway()->createPayment(['customer' => $s->asaasCustomerId, 'billingType' => $remota['billingType'], 'value' => $remota['value'], 'dueDate' => $remota['nextDueDate'], 'description' => $remota['description']]);
        $p = ['subscription' => $s->asaasSubscriptionId, 'externalReference' => "sub:{$s->id}"] + $p;
        $this->gateway()->mutateSilently($p['id'], $p);
        $this->assertSame('PROCESSED', $this->evento($p, 'PAYMENT_CREATED'));
        $this->assertSame('PROCESSED', $this->evento(['status' => 'RECEIVED', 'paymentDate' => B::todaySP()] + $p, 'PAYMENT_RECEIVED'));

        return PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->firstOrFail();
    }

    public function test_reativar_depois_de_agendar_plano_menor_devolve_o_valor_do_plano_atual_ao_provedor(): void
    {
        $t = $this->ativo('BUSINESS');
        $t['client']->post('/subscription/change-plan', ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY'])->assertOk();
        $this->assertEquals(119, $this->remota($t)['value']);
        $this->cancelarEReativar($t);

        $tela = $t['client']->get('/subscription')->json('subscription');
        $this->assertSame(['BUSINESS', '419.00', null], [$tela['plan']['code'], $tela['value'], $tela['pendingPlan']]);
        $remota = $this->remota($t);
        $this->assertEquals([419, 'ACTIVE', 'MONTHLY'], [$remota['value'], $remota['status'], $remota['cycle']]);
        $this->assertStringContainsString($tela['plan']['name'], $remota['description']);
        $this->assertSame('419.00', B::fixed2($this->renovar($t)->value));
    }

    public function test_reativar_depois_de_agendar_outro_ciclo_devolve_o_ciclo_atual(): void
    {
        $t = $this->ativo('PROFISSIONAL', 'YEARLY');
        $antes = $this->remota($t);
        $t['client']->post('/subscription/change-plan', ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY'])->assertOk();
        $this->assertSame('MONTHLY', $this->remota($t)['cycle']);
        $this->cancelarEReativar($t);

        $remota = $this->remota($t);
        $this->assertSame('YEARLY', $remota['cycle']);
        $this->assertEquals($antes['value'], $remota['value']);
        $this->assertSame($antes['description'], $remota['description']);
    }

    public function test_reativar_depois_de_reajuste_agendado_mantem_o_preco_que_a_tela_mostra(): void
    {
        $t = $this->ativo();
        $plans = app(PlansService::class);
        $plan = $this->planoFixture('REATIVA', '700.00');
        app(SubscriptionService::class)->changePlan($t['tenant']->id, ['planCode' => $plan->code, 'cycle' => 'MONTHLY', 'when' => 'NOW_NO_CHARGE'], 'ADMIN');
        $u = $plans->update($plan->id, ['prices' => [['cycle' => 'MONTHLY', 'value' => '800.00']], 'applyPriceToExisting' => true]);
        $plans->repriceBatch($plan->id, $u['reprice']['id']);
        $this->assertEquals(800, $this->remota($t)['value']);
        $this->cancelarEReativar($t);

        $this->assertSame('700.00', $t['client']->get('/subscription')->json('subscription.value'));
        $this->assertEquals(700, $this->remota($t)['value']);
        $this->assertSame('700.00', B::fixed2($this->renovar($t)->value));
    }
}
