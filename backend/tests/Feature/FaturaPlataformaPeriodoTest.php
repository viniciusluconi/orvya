<?php

namespace Tests\Feature;

use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Período que a fatura da recorrência paga: o ciclo dela e a data original da recorrência, não a prorrogada. */
class FaturaPlataformaPeriodoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    /** Contrata, tira a cobrança seguinte que o simulador já criou e devolve o fim do período pago. */
    private function semRenovacaoGerada(string $plano, string $ciclo): array
    {
        $t = $this->ativo($plano, $ciclo);
        $inv = $this->renovacao($t);
        $this->gateway()->deletePayment($inv->asaasPaymentId);
        $inv->update(['status' => 'CANCELED']);

        return [$t, B::isoOf($this->sub($t)->currentPeriodEnd)];
    }

    public function test_renovacao_com_mudanca_de_ciclo_agendada_paga_antes_da_data(): void
    {
        foreach ([['YEARLY', 'MONTHLY', 'mensal'], ['MONTHLY', 'YEARLY', 'anual']] as [$de, $para, $rotulo]) {
            [$t, $fim] = $this->semRenovacaoGerada('PROFISSIONAL', $de);
            $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/change-plan", ['planCode' => 'PROFISSIONAL', 'cycle' => $para, 'when' => 'NEXT_RENEWAL'])->assertOk();
            $inv = $this->gerarRenovacao($t, $fim);
            $this->assertSame($para, $inv->cycle);
            $this->assertStringContainsString("($rotulo)", (string) $inv->description);
            $this->assertSame(B::fixed2($inv->value), B::fixed2($this->gateway()->getSubscription($this->sub($t)->asaasSubscriptionId)['value']));

            $this->pagar($inv);
            $s = $this->sub($t);
            $proximo = B::isoOf(B::addCycle(B::dateOf($fim), $para));
            $this->assertSame([$fim, $proximo], [B::isoOf($s->currentPeriodStart), B::isoOf($s->currentPeriodEnd)], "$de para $para");

            // Na data, a mudança se aplica sem mexer no período já pago, e o cancelamento respeita esse fim.
            Carbon::setTestNow(Carbon::parse("{$fim}T12:00:00Z"));
            app(SubscriptionService::class)->applyScheduled();
            Carbon::setTestNow();
            $this->assertSame([$para, $proximo], [$this->sub($t)->cycle, B::isoOf($this->sub($t)->currentPeriodEnd)]);
            $c = $t['client']->post('/subscription/cancel', ['reason' => 'Encerrando']);
            $this->assertSame($proximo, substr((string) $c->json('cancelAt'), 0, 10));
        }
    }

    public function test_fatura_gravada_com_o_ciclo_antigo_antes_da_correcao_tambem_paga_o_ciclo_agendado(): void
    {
        [$t, $fim] = $this->semRenovacaoGerada('PROFISSIONAL', 'YEARLY');
        $t['client']->post('/subscription/change-plan', ['planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY'])->assertOk();
        $inv = $this->gerarRenovacao($t, $fim);
        $inv->update(['cycle' => 'YEARLY']);
        $this->pagar($inv);
        $this->assertSame(B::isoOf(B::addCycle(B::dateOf($fim), 'MONTHLY')), B::isoOf($this->sub($t)->currentPeriodEnd));
    }

    public function test_descricao_da_renovacao_segue_o_plano_agendado(): void
    {
        [$t, $fim] = $this->semRenovacaoGerada('BUSINESS', 'MONTHLY');
        $t['client']->post('/subscription/change-plan', ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY'])->assertOk();
        $nome = $this->sub($t)->plan->newQuery()->where('code', 'ESSENCIAL')->value('name');
        $this->assertSame("Orvya — Plano $nome (mensal)", $this->gerarRenovacao($t, $fim)->description);

        // A que já existia ao agendar muda de valor e de descrição juntos; a avulsa fica com a descrição dela.
        $t = $this->ativo('BUSINESS');
        $inv = $this->renovacao($t);
        $avulsa = $this->avulsa($t);
        $t['client']->post('/subscription/change-plan', ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY'])->assertOk();
        $this->assertSame(['119.00', "Orvya — Plano $nome (mensal)"], [B::fixed2($this->fatura($inv->id)->value), $this->fatura($inv->id)->description]);
        $this->evento(['description' => 'Outro texto'] + $this->gateway()->getPayment($avulsa->json('asaasPaymentId')), 'PAYMENT_UPDATED');
        $this->assertSame('Implantação', $this->fatura($avulsa->json('id'))->description);
    }

    public function test_mudar_o_ciclo_com_a_renovacao_prorrogada_em_aberto_mantem_a_data_da_recorrencia(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/invoices/{$inv->id}/due-date", ['dueDate' => B::addDaysIso(B::isoOf($inv->dueDate), 15)])->assertOk();
        $sa->post("/superadmin/subscriptions/{$this->sub($t)->id}/change-plan", ['planCode' => 'PROFISSIONAL', 'cycle' => 'YEARLY', 'when' => 'NEXT_RENEWAL'])->assertOk();
        $proxima = $this->gateway()->getSubscription($this->sub($t)->asaasSubscriptionId)['nextDueDate'];
        $this->pagar($this->fatura($inv->id));
        $this->assertSame(B::isoOf($this->sub($t)->currentPeriodEnd), $proxima);
    }

    /** Renovação prorrogada em 10 dias e paga, com a cobrança seguinte já gerada na data original da recorrência. */
    private function prorrogadaEPaga(string $via): array
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $original = B::isoOf($inv->dueDate);
        if ($via === 'painel') {
            $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/due-date", ['dueDate' => B::addDaysIso($original, 4)])->assertOk();
            $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/due-date", ['dueDate' => B::addDaysIso($original, 10)])->assertOk();
        } else {
            $this->gateway()->updatePayment($inv->asaasPaymentId, ['dueDate' => B::addDaysIso($original, 10)]);
            $this->evento($this->gateway()->getPayment($inv->asaasPaymentId), 'PAYMENT_UPDATED');
        }
        $this->assertSame(B::addDaysIso($original, 10), B::isoOf($this->fatura($inv->id)->dueDate));
        $proxima = B::isoOf(B::addCycle(B::dateOf($original), 'MONTHLY'));
        $seguinte = $this->gerarRenovacao($t, $proxima);
        $this->pagar($this->fatura($inv->id));

        return [$t, $original, $proxima, $seguinte];
    }

    public function test_renovacao_prorrogada_paga_o_periodo_da_data_original(): void
    {
        foreach (['painel', 'provedor'] as $via) {
            [$t, $original, $proxima, $seguinte] = $this->prorrogadaEPaga($via);
            $s = $this->sub($t);
            $this->assertSame([$original, $proxima], [B::isoOf($s->currentPeriodStart), B::isoOf($s->currentPeriodEnd)], $via);

            $c = $t['client']->post('/subscription/cancel', ['reason' => 'Encerrando']);
            $this->assertSame($proxima, substr((string) $c->json('cancelAt'), 0, 10));
            $this->assertSame('CANCELED', $this->fatura($seguinte->id)->status);
            $this->assertTrue($this->gateway()->getPayment($seguinte->asaasPaymentId)['deleted']);
        }
    }

    public function test_passar_para_o_anual_depois_da_prorrogacao_nao_deixa_a_mensalidade_seguinte(): void
    {
        [$t, , , $seguinte] = $this->prorrogadaEPaga('painel');
        $t['client']->post('/subscription/change-plan', ['planCode' => 'PROFISSIONAL', 'cycle' => 'YEARLY'])->assertOk();
        $this->assertSame('CANCELED', $this->fatura($seguinte->id)->status);
    }

    public function test_data_original_informada_pelo_provedor_vale_para_a_fatura_prorrogada_antes_da_correcao(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $original = B::isoOf($inv->dueDate);
        $nova = B::addDaysIso($original, 10);
        $inv->update(['dueDate' => B::dateOf($nova)]);
        $this->evento(['status' => 'RECEIVED', 'dueDate' => $nova, 'originalDueDate' => $original, 'paymentDate' => B::todaySP()] + $this->gateway()->getPayment($inv->asaasPaymentId), 'PAYMENT_RECEIVED');
        $this->assertSame($original, B::isoOf($this->sub($t)->currentPeriodStart));
    }

    public function test_primeira_fatura_prorrogada_alem_de_um_ciclo_ainda_libera_o_acesso(): void
    {
        $t = $this->trial();
        $id = $t['client']->post('/subscription/checkout', $this->corpo())->json('invoice.id');
        $sa = $this->createSuperAdmin()['client'];
        $sa->post("/superadmin/invoices/$id/due-date", ['dueDate' => self::emDias(45)])->assertOk();
        Carbon::setTestNow(Carbon::now()->addDays(44));
        $this->pagar($this->fatura($id));
        $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
        $this->assertSame(self::emDias(1), B::isoOf($this->sub($t)->currentPeriodStart));
    }
}
