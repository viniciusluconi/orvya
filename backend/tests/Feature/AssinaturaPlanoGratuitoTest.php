<?php

namespace Tests\Feature;

use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\ReconcileService;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/AssinaturaFixtures.php';

/** Quem desce para um plano gratuito não tem mais recorrência no provedor, e volta a pagar por uma contratação. */
class AssinaturaPlanoGratuitoTest extends TestCase
{
    use AssinaturaFixtures;

    private function divergencias(array $t): array
    {
        ReconciliationRun::admin()->where('status', 'RUNNING')->update(['status' => 'FAILED', 'finishedAt' => Carbon::now()]);
        $run = app(ReconcileService::class)->start('PLATFORM');

        return ReconciliationItem::admin()->where('runId', $run->id)->where('tenantId', $t['tenant']->id)->pluck('type')->all();
    }

    public function test_descer_para_o_gratuito_encerra_a_recorrencia_e_voltar_a_pagar_passa_pela_contratacao(): void
    {
        $gratis = $this->planoFixture('GRATIS', '0.00');
        $gratis->update(['isPublic' => true]);
        $t = $this->ativo();
        $antiga = $this->sub($t)->asaasSubscriptionId;
        $this->sub($t)->update(['lastAsaasOpAt' => Carbon::now()->subDay()]);
        $t['client']->post('/subscription/change-plan', ['planCode' => $gratis->code, 'cycle' => 'MONTHLY'])->assertOk()->assertJsonPath('scheduled', true);

        // O aviso da inativação que o próprio Orvya pediu não é divergência.
        app(WebhooksService::class)->ingest(['scope' => 'PLATFORM', 'payload' => ['id' => 'evt_'.self::uid(), 'event' => 'SUBSCRIPTION_INACTIVATED', 'subscription' => $this->remota($t)]], ['inline' => 'await']);
        $this->assertSame(0, ReconciliationItem::admin()->where('tenantId', $t['tenant']->id)->count());

        $this->sub($t)->update(['pendingChangeAt' => Carbon::now()->subSecond()]);
        app(SubscriptionService::class)->applyScheduled();
        $s = $this->sub($t);
        $this->assertSame([$gratis->id, null], [$s->planId, $s->asaasSubscriptionId]);
        $this->assertTrue($this->gateway()->getSubscription($antiga)['deleted'] ?? false);
        $this->assertSame([], $this->divergencias($t));

        $s->update(['currentPeriodEnd' => B::dateOf(B::addDaysIso(B::todaySP(), -40))]);
        $this->assertSame('CHECKOUT_REQUIRED', $t['client']->post('/subscription/change-plan', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertStatus(409)->json('error.code'));
        $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'))->assertOk();
        $this->assertGreaterThanOrEqual(0, strcmp($this->remota($t)['nextDueDate'], B::todaySP()));
    }

    /** Quem já estava no gratuito com a recorrência antiga presa também volta pela contratação. */
    public function test_recorrencia_antiga_presa_no_plano_gratuito_nao_impede_a_nova_contratacao(): void
    {
        $gratis = $this->planoFixture('GRATIS', '0.00');
        $t = $this->ativo();
        $antiga = $this->sub($t)->asaasSubscriptionId;
        $this->gateway()->updateSubscription($antiga, ['status' => 'INACTIVE']);
        $this->sub($t)->update(['planId' => $gratis->id, 'contractedPrice' => '0.00', 'currentPeriodEnd' => B::dateOf(B::addDaysIso(B::todaySP(), -40))]);

        $this->assertSame('CHECKOUT_REQUIRED', $t['client']->post('/subscription/change-plan', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertStatus(409)->json('error.code'));
        $t['client']->post('/subscription/checkout', $this->corpo('BUSINESS'))->assertOk();
        $this->assertTrue($this->gateway()->getSubscription($antiga)['deleted'] ?? false);
        $this->assertNotSame($antiga, $this->sub($t)->asaasSubscriptionId);
    }

    public function test_desistir_do_gratuito_antes_da_data_mantem_a_recorrencia(): void
    {
        $gratis = $this->planoFixture('GRATIS', '0.00');
        $gratis->update(['isPublic' => true]);
        $t = $this->ativo();
        $fim = B::isoOf($this->sub($t)->currentPeriodEnd);
        $t['client']->post('/subscription/change-plan', ['planCode' => $gratis->code, 'cycle' => 'MONTHLY'])->assertOk();
        $t['client']->del('/subscription/scheduled-change')->assertOk();
        $remota = $this->remota($t);
        $this->assertEquals(['ACTIVE', 219, $fim], [$remota['status'], $remota['value'], $remota['nextDueDate']]);
    }

    /** No Super Admin o valor zero é reversível: a cobrança volta na mesma recorrência, nunca com data no passado. */
    public function test_super_admin_que_zera_o_valor_e_volta_atras_retoma_a_cobranca_a_partir_de_hoje(): void
    {
        $t = $this->ativo();
        $mudar = fn (string $preco) => $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/change-plan", ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY', 'when' => 'NOW_NO_CHARGE', 'customPrice' => $preco])->assertOk();
        $mudar('0.00');
        $this->assertSame('INACTIVE', $this->remota($t)['status']);
        $this->sub($t)->update(['currentPeriodEnd' => B::dateOf(B::addDaysIso(B::todaySP(), -40))]);
        $mudar('150.00');
        $remota = $this->remota($t);
        $this->assertEquals(['ACTIVE', 150, B::todaySP()], [$remota['status'], $remota['value'], $remota['nextDueDate']]);
    }

    /** Sem o que cobrar, a recorrência parada é esperada; com plano pago, ou removida do provedor, continua sendo divergência. */
    public function test_conferencia_so_acusa_a_recorrencia_parada_de_quem_tem_o_que_pagar(): void
    {
        $gratis = $this->planoFixture('GRATIS', '0.00');
        foreach (['NOW_NO_CHARGE', 'NEXT_RENEWAL'] as $quando) {
            $t = $this->ativo();
            $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/change-plan", ['planCode' => $gratis->code, 'cycle' => 'MONTHLY', 'when' => $quando])->assertOk();
            $this->assertSame('INACTIVE', $this->remota($t)['status']);
            $this->assertSame([], $this->divergencias($t), $quando);
        }
        $this->gateway()->deleteSubscription($this->sub($t)->asaasSubscriptionId);
        $this->assertSame(['SUBSCRIPTION_MISMATCH'], $this->divergencias($t));

        $t = $this->ativo();
        $this->gateway()->updateSubscription($this->sub($t)->asaasSubscriptionId, ['status' => 'INACTIVE']);
        $this->assertSame(['SUBSCRIPTION_MISMATCH'], $this->divergencias($t));
    }
}
