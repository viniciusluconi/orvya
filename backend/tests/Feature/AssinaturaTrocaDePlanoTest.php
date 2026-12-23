<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

require_once __DIR__.'/AssinaturaFixtures.php';

/** Mudança de plano: só a troca que valeu cobra o ajuste, e o provedor nunca fica com as condições de uma que falhou. */
class AssinaturaTrocaDePlanoTest extends TestCase
{
    use AssinaturaFixtures;

    /** @return Collection<int, PlatformInvoice> */
    private function ajustes(array $t): Collection
    {
        return PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'PRORATION')->orderBy('createdAt')->get();
    }

    private function trocar(array $t, string $plano, string $ciclo = 'MONTHLY')
    {
        return $t['client']->post('/subscription/change-plan', ['planCode' => $plano, 'cycle' => $ciclo]);
    }

    private function vivas(array $t): array
    {
        $cliente = $this->sub($t)->asaasCustomerId;

        return array_values(array_filter($this->gateway()->listPayments([]), static fn ($p) => $p['customer'] === $cliente && empty($p['deleted']) && $p['status'] === 'PENDING' && str_starts_with((string) $p['description'], 'Ajuste')));
    }

    public function test_renovacao_em_analise_recusa_a_troca_sem_emitir_o_ajuste(): void
    {
        $t = $this->ativo();
        $this->gateway()->mutateSilently($this->aberta($t)->asaasPaymentId, ['status' => 'AWAITING_RISK_ANALYSIS']);
        $this->assertSame('PAYMENT_IN_ANALYSIS', $this->trocar($t, 'BUSINESS')->assertStatus(409)->json('error.code'));
        $this->assertCount(0, $this->ajustes($t));
        $this->assertCount(0, $this->vivas($t));
    }

    public static function falhas(): array
    {
        return [
            'ao alterar a recorrência' => [['updateSubscription']],
            'ao alterar a próxima cobrança' => [['updatePayment']],
            'ao emitir o ajuste' => [['createPayment']],
        ];
    }

    /** @param list<string> $falham */
    #[DataProvider('falhas')]
    public function test_troca_que_falha_nao_deixa_divida_nem_valor_novo_no_provedor(array $falham): void
    {
        $t = $this->ativo();
        foreach ($falham as $metodo) {
            ProvedorRoteiro::$antes[$metodo][] = self::semRede();
        }
        $this->trocar($t, 'BUSINESS')->assertStatus(502);

        $this->assertSame('PROFISSIONAL', $t['client']->get('/subscription')->json('subscription.plan.code'));
        $this->assertSame(['CANCELED'], $this->ajustes($t)->pluck('status')->all());
        $this->assertCount(0, $this->vivas($t));
        $this->assertEquals(219, $this->remota($t)['value']);
        $this->assertEquals(219, $this->gateway()->getPayment($this->aberta($t)->asaasPaymentId)['value']);
    }

    /** Provedor fora também para desfazer: a sobra não vira atraso e sai do provedor na tentativa seguinte. */
    public function test_ajuste_que_nao_deu_para_excluir_nao_leva_ao_atraso_e_sai_na_tentativa_seguinte(): void
    {
        $t = $this->ativo();
        ProvedorRoteiro::$antes['updateSubscription'][] = self::semRede();
        ProvedorRoteiro::$antes['deletePayment'][] = self::semRede();
        $this->trocar($t, 'ENTERPRISE')->assertStatus(502);
        $this->assertCount(1, $this->vivas($t));
        $this->assertSame('IGNORED_STALE', $this->evento(['status' => 'OVERDUE'] + $this->vivas($t)[0], 'PAYMENT_OVERDUE'));
        $this->assertSame(['ACTIVE', 'ACTIVE'], [$this->sub($t)->status, $this->tenantRow($t)->status]);

        $r = $this->trocar($t, 'BUSINESS');
        $r->assertOk();
        $this->assertSame([$r->json('prorationInvoice.asaasPaymentId')], array_column($this->vivas($t), 'id'));
    }

    /** A cobrança foi criada, a resposta se perdeu e a exclusão também falhou: a tentativa seguinte ainda a encontra. */
    public function test_ajuste_criado_sem_resposta_tambem_sai_do_provedor(): void
    {
        $t = $this->ativo();
        ProvedorRoteiro::$depois['createPayment'][] = self::semRede();
        ProvedorRoteiro::$antes['deletePayment'][] = self::semRede();
        $this->trocar($t, 'ENTERPRISE')->assertStatus(502);
        $this->assertCount(1, $this->vivas($t));
        $r = $this->trocar($t, 'BUSINESS');
        $r->assertOk();
        $this->assertSame([$r->json('prorationInvoice.asaasPaymentId')], array_column($this->vivas($t), 'id'));
    }

    public function test_refazer_com_outro_plano_cobra_um_ajuste_so(): void
    {
        $t = $this->ativo();
        ProvedorRoteiro::$antes['updateSubscription'][] = self::semRede();
        $this->trocar($t, 'ENTERPRISE')->assertStatus(502);
        $r = $this->trocar($t, 'BUSINESS');
        $r->assertOk();
        $this->assertSame(['200.00', 'PENDING'], [$r->json('prorationInvoice.value'), $r->json('prorationInvoice.status')]);
        $abertas = $this->ajustes($t)->where('status', 'PENDING');
        $this->assertSame([$r->json('prorationInvoice.id')], $abertas->pluck('id')->all());
        $this->assertCount(1, $this->vivas($t));
    }

    /** Ajuste em aberto de uma troca que falhou antes deste controle: qualquer mudança seguinte o encerra. */
    public function test_sobra_antiga_em_aberto_e_encerrada_mas_o_ajuste_devido_continua(): void
    {
        $t = $this->ativo('ESSENCIAL');
        $devido = $this->trocar($t, 'PROFISSIONAL')->assertOk()->json('prorationInvoice.id');
        Carbon::setTestNow(Carbon::now()->addMinute());
        $sobra = $this->ajusteAntigo($t, true);
        $r = $this->trocar($t, 'BUSINESS');
        $r->assertOk();
        $this->assertSame('CANCELED', $sobra->fresh()->status);
        $this->assertTrue($this->gateway()->getPayment($sobra->asaasPaymentId)['deleted'] ?? false);
        $this->assertSame('PENDING', PlatformInvoice::admin()->findOrFail($devido)->status);
        $this->assertCount(2, $this->vivas($t));
    }

    private function ajusteAntigo(array $t, bool $emitido): PlatformInvoice
    {
        $s = $this->sub($t);
        $id = 'pc_'.self::uid();
        $p = $emitido ? $this->gateway()->createPayment(['customer' => $s->asaasCustomerId, 'billingType' => 'PIX', 'value' => 879, 'dueDate' => B::addDaysIso(B::todaySP(), 1), 'description' => 'Ajuste pro-rata — Plano Corporativo', 'externalReference' => "inv:$id"]) : null;

        return PlatformInvoice::admin()->create(['id' => $id, 'externalReference' => "inv:$id", 'subscriptionId' => $s->id, 'tenantId' => $s->tenantId, 'kind' => 'PRORATION', 'description' => 'Ajuste pro-rata — Plano Corporativo', 'value' => '879.00', 'dueDate' => B::dateOf(B::addDaysIso(B::todaySP(), 1)), 'status' => 'PENDING', 'billingType' => 'PIX', 'asaasPaymentId' => $p['id'] ?? null]);
    }

    public function test_ajuste_cancelado_pelo_suporte_e_cobrado_de_novo_na_nova_tentativa(): void
    {
        $t = $this->ativo();
        ProvedorRoteiro::$antes['updateSubscription'][] = self::semRede();
        $this->trocar($t, 'BUSINESS')->assertStatus(502);
        // Como a fatura fica depois de "Cancelar fatura" no Super Admin.
        $antiga = $this->ajustes($t)->first();
        $antiga->update(['status' => 'CANCELED', 'failureReason' => null]);
        foreach ($this->vivas($t) as $p) {
            $this->gateway()->deletePayment($p['id']);
        }

        $this->assertSame('200.00', $t['client']->post('/subscription/change-plan/preview', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->json('prorationAmount'));
        $r = $this->trocar($t, 'BUSINESS');
        $r->assertOk();
        $this->assertSame(['BUSINESS', 'PENDING', '200.00'], [$r->json('subscription.plan.code'), $r->json('prorationInvoice.status'), $r->json('prorationInvoice.value')]);
        $this->assertNotSame($antiga->id, $r->json('prorationInvoice.id'));
        $this->assertSame([$r->json('prorationInvoice.asaasPaymentId')], array_column($this->vivas($t), 'id'));
        $this->assertSame('CANCELED', $antiga->fresh()->status);
    }

    /** O aviso da exclusão da cobrança anterior pode chegar depois da nova: não pode cancelar o que está valendo. */
    public function test_refazer_o_mesmo_plano_reaproveita_a_fatura_e_ignora_o_aviso_atrasado_da_exclusao(): void
    {
        $t = $this->ativo();
        ProvedorRoteiro::$antes['updateSubscription'][] = self::semRede();
        $this->trocar($t, 'BUSINESS')->assertStatus(502);
        $antiga = $this->ajustes($t)->first();
        $r = $this->trocar($t, 'BUSINESS');
        $r->assertOk();
        $this->assertSame($antiga->id, $r->json('prorationInvoice.id'));
        $this->assertNotSame($antiga->asaasPaymentId, $r->json('prorationInvoice.asaasPaymentId'));
        $this->assertNull($r->json('prorationInvoice.failureReason'));

        $excluida = $this->gateway()->getPayment($antiga->asaasPaymentId);
        $this->assertTrue($excluida['deleted']);
        $this->evento(['status' => 'DELETED'] + $excluida, 'PAYMENT_DELETED');
        $this->assertSame('PENDING', PlatformInvoice::admin()->findOrFail($antiga->id)->status);
    }

    public function test_emissao_que_nao_chegou_nao_impede_refazer_dias_depois(): void
    {
        $t = $this->ativo();
        ProvedorRoteiro::$antes['createPayment'][] = self::semRede();
        $this->trocar($t, 'BUSINESS')->assertStatus(502);
        // Dias depois, o vencimento gravado na primeira tentativa já passou, e o provedor recusa data passada.
        $this->ajustes($t)->first()->update(['dueDate' => B::dateOf(B::addDaysIso(B::todaySP(), -4))]);
        $r = $this->trocar($t, 'BUSINESS');
        $r->assertOk();
        $this->assertSame(B::addDaysIso(B::todaySP(), 1), substr($r->json('prorationInvoice.dueDate'), 0, 10));
        $this->assertSame('PENDING', $r->json('prorationInvoice.status'));
    }

    /** Fatura sem emissão no provedor, inclusive as que já existem, não segura o cancelamento da assinatura. */
    public function test_fatura_que_nunca_foi_emitida_nao_segura_o_cancelamento(): void
    {
        foreach (['agora', 'na data'] as $quando) {
            $t = $this->ativo();
            $fantasma = $this->ajusteAntigo($t, false);
            $id = $this->sub($t)->id;
            if ($quando === 'agora') {
                $r = $t['sa']['client']->post("/superadmin/subscriptions/$id/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertStatus(409);
                $this->assertStringContainsString('minutos', $r->json('error.message'));
            }
            PlatformInvoice::admin()->where('id', $fantasma->id)->update(['updatedAt' => Carbon::now()->subMinutes(11)]);
            if ($quando === 'agora') {
                $t['sa']['client']->post("/superadmin/subscriptions/$id/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertSuccessful();
            } else {
                $t['client']->post('/subscription/cancel', ['reason' => 'x'])->assertOk();
                $this->sub($t)->update(['cancelAt' => Carbon::now()->subSecond()]);
                app(SubscriptionService::class)->applyScheduled();
            }
            $this->assertSame(['CANCELED', 'CANCELED', 'CANCELED'], [$this->sub($t)->status, $this->tenantRow($t)->status, $fantasma->fresh()->status], $quando);
        }
    }

    /** Quem pagou a renovação adiantada tem dois períodos pagos: os dois entram na conta da troca. */
    public function test_renovacao_paga_adiantada_conta_todos_os_dias_pagos(): void
    {
        $t = $this->ativo();
        $inicio = B::isoOf($this->sub($t)->currentPeriodStart);
        $previa = fn (string $plano, string $ciclo) => $t['client']->post('/subscription/change-plan/preview', ['planCode' => $plano, 'cycle' => $ciclo])->assertOk()->json('prorationAmount');
        $anual = (float) $previa('PROFISSIONAL', 'YEARLY');
        $this->assertSame('200.00', $previa('BUSINESS', 'MONTHLY'));

        $t['sa']['client']->post("/superadmin/invoices/{$this->aberta($t)->id}/simulate", ['event' => 'PAYMENT_RECEIVED'])->assertStatus(202);
        $this->assertNotSame($inicio, B::isoOf($this->sub($t)->currentPeriodStart));
        $this->assertSame('400.00', $previa('BUSINESS', 'MONTHLY'));
        $this->assertSame(B::fixed2($anual - 219), $previa('PROFISSIONAL', 'YEARLY'));
    }

    /** No meio do primeiro período, com o segundo já pago: só os dias que faltam do primeiro, mais o segundo inteiro. */
    public function test_dias_que_ja_passaram_do_periodo_atual_nao_viram_credito(): void
    {
        $t = $this->ativo();
        $dia = static fn (int $n) => B::dateOf(B::addDaysIso(B::todaySP(), $n));
        PlatformInvoice::admin()->findOrFail($t['first'])->update(['dueDate' => $dia(-20), 'cycle' => 'MONTHLY']);
        $s = $this->sub($t);
        $meio = B::addCycle($dia(-20), 'MONTHLY');
        $s->update(['currentPeriodStart' => $meio, 'currentPeriodEnd' => B::addCycle($meio, 'MONTHLY')]);
        $total = B::daysBetween($dia(-20), $meio);
        $faltam = B::daysBetween($dia(0), $meio);

        $previa = $t['client']->post('/subscription/change-plan/preview', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertOk();
        $this->assertSame(B::fixed2(200 + round(200 * $faltam / $total, 2)), $previa->json('prorationAmount'));

        // Sem fatura paga que cubra os dias de hoje até o início (primeira contratação), eles não entram.
        PlatformInvoice::admin()->findOrFail($t['first'])->update(['dueDate' => $dia(-90)]);
        $previa = $t['client']->post('/subscription/change-plan/preview', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY']);
        $this->assertSame('200.00', $previa->json('prorationAmount'));
    }

    /** A fatura prorrogada paga os dias da data original dela: prorrogar não aumenta o crédito da troca. */
    public function test_fatura_prorrogada_conta_os_dias_pagos_da_data_original(): void
    {
        $t = $this->ativo();
        $dia = static fn (int $n) => B::dateOf(B::addDaysIso(B::todaySP(), $n));
        $meio = B::addCycle($dia(-20), 'MONTHLY');
        $this->sub($t)->update(['currentPeriodStart' => $meio, 'currentPeriodEnd' => B::addCycle($meio, 'MONTHLY')]);
        $previa = fn () => $t['client']->post('/subscription/change-plan/preview', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->assertOk()->json('prorationAmount');
        $fatura = PlatformInvoice::admin()->findOrFail($t['first']);
        $fatura->update(['dueDate' => $dia(-20), 'cycle' => 'MONTHLY']);
        $esperado = $previa();
        foreach ([-5, 20] as $prorrogada) {
            $fatura->update(['dueDate' => $dia($prorrogada), 'originalDueDate' => $dia(-20)]);
            $this->assertSame($esperado, $previa(), "prorrogada para $prorrogada dias");
        }
    }

    /** Só quem paga entra em expansão e perda: teste, cortesia e suspenso não têm receita que mude. */
    public function test_mudar_o_plano_de_quem_nao_paga_nao_conta_como_receita(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $delta = function (array $t) use ($sa) {
            $id = $this->sub($t)->id;
            $sa->post("/superadmin/subscriptions/$id/change-plan", ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY', 'when' => 'NOW_NO_CHARGE'])->assertOk();

            return AuditLog::admin()->where('entityId', $id)->where('action', 'tenant.plan.change')->firstOrFail()->after['deltaMrr'];
        };
        $teste = $this->trial('ESSENCIAL');
        $cortesia = $this->escritorio('ESSENCIAL');
        $this->sub($cortesia)->update(['status' => 'ACTIVE', 'isComplimentary' => true]);
        $pagante = $this->ativo('ESSENCIAL');
        $this->assertEquals([0, 0, 300], [$delta($teste), $delta($cortesia), $delta($pagante)]);
    }

    /** A cobrança dos dias já usados é decisão do dono; o que a pessoa lê precisa bater com o que foi feito. */
    public function test_plano_menor_agendado_com_a_renovacao_vencida_nao_vale_em_data_passada(): void
    {
        $t = $this->ativo('BUSINESS');
        $vencida = $this->aberta($t);
        $this->vencer($t, $vencida, 14);
        $amanha = B::addDaysIso(B::todaySP(), 1);
        $previa = $t['client']->post('/subscription/change-plan/preview', ['planCode' => 'ESSENCIAL', 'cycle' => 'MONTHLY'])->assertOk();
        $this->assertSame($amanha, substr($previa->json('effectiveAt'), 0, 10));
        $r = $this->trocar($t, 'ESSENCIAL')->assertOk();
        $this->assertSame([true, $amanha, $amanha], [$r->json('scheduled'), substr($r->json('effectiveAt'), 0, 10), substr($r->json('subscription.pendingChangeAt'), 0, 10)]);
        // O Super Admin vê a mesma data que o escritório.
        $lista = $t['sa']['client']->get('/superadmin/subscriptions?pageSize=100')->assertOk()->json('data');
        $this->assertSame($amanha, substr((string) array_column($lista, null, 'id')[$this->sub($t)->id]['pendingChangeAt'], 0, 10));

        $vencida->refresh();
        $this->assertSame('119.00', B::fixed2($vencida->value));
        $this->assertStringContainsString(Plan::admin()->where('code', 'ESSENCIAL')->value('name'), $vencida->description);

        // Desfeita a mudança, valor e descrição voltam.
        $t['client']->del('/subscription/scheduled-change')->assertOk();
        $vencida->refresh();
        $this->assertSame('419.00', B::fixed2($vencida->value));
        $this->assertStringContainsString(Plan::admin()->where('code', 'BUSINESS')->value('name'), $vencida->description);
    }

    /** A mudança falhou e o ajuste não saiu do provedor: cancelar a assinatura não pode deixá-lo pagável. */
    public function test_ajuste_que_nao_saiu_do_provedor_sai_no_cancelamento_da_assinatura(): void
    {
        foreach (['agora', 'na data'] as $quando) {
            $t = $this->ativo();
            ProvedorRoteiro::$antes['updateSubscription'][] = self::semRede();
            ProvedorRoteiro::$antes['deletePayment'][] = self::semRede();
            $this->trocar($t, 'BUSINESS')->assertStatus(502);
            $this->assertCount(1, $this->vivas($t));
            if ($quando === 'agora') {
                $t['sa']['client']->post("/superadmin/subscriptions/{$this->sub($t)->id}/cancel", ['when' => 'NOW', 'reason' => 'x'])->assertSuccessful();
            } else {
                $t['client']->post('/subscription/cancel', ['reason' => 'x'])->assertOk();
                $this->sub($t)->update(['cancelAt' => Carbon::now()->subSecond()]);
                app(SubscriptionService::class)->applyScheduled();
            }
            $this->assertSame('CANCELED', $this->sub($t)->status, $quando);
            $this->assertCount(0, $this->vivas($t), $quando);
        }
    }
}
