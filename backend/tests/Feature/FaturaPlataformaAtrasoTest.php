<?php

namespace Tests\Feature;

use App\Models\OutboundMessage;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\DunningService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/**
 * Atraso do escritório: só existe enquanto houver fatura da plataforma vencida. Cancelar, prorrogar (aqui ou no
 * provedor) ou pagar a última vencida tira o escritório do atraso e da suspensão por inadimplência; quem foi suspenso
 * por outro motivo continua suspenso.
 */
class FaturaPlataformaAtrasoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    private const POLITICA = ['enabled' => true, 'overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60];

    public function test_cancelar_a_fatura_vencida_tira_o_escritorio_do_atraso(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 12);
        app(DunningService::class)->run();
        $this->assertSame(['PAST_DUE', 'PAST_DUE'], array_slice($this->situacao($t), 0, 2));

        $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/cancel", ['reason' => 'Dívida perdoada'])->assertOk();
        $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
        $this->assertNull($this->sub($t)->pastDueSince);
    }

    public function test_prorrogar_a_fatura_vencida_tira_do_atraso_e_da_suspensao_por_inadimplencia(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 16);
        app(DunningService::class)->run();
        $this->assertSame(['SUSPENDED', 'SUSPENDED', 4], $this->situacao($t));

        $r = $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/due-date", ['dueDate' => self::emDias(10)]);
        $r->assertOk();
        $this->assertSame('PENDING', $r->json('status'));
        $this->assertSame(self::emDias(10), substr((string) $r->json('dueDate'), 0, 10));
        $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
        $this->assertNull($this->tenantRow($t)->suspendedReason);

        // Venceu de novo: a régua recomeça do primeiro aviso.
        $this->vencer($inv->id, 1);
        app(DunningService::class)->run();
        $this->assertSame(['PAST_DUE', 'PAST_DUE', 1], $this->situacao($t));
    }

    public function test_a_mesma_fatura_que_volta_a_vencer_avisa_de_novo_antes_de_suspender(): void
    {
        app(DunningService::class)->savePolicy(self::POLITICA);
        $regua = app(DunningService::class);
        foreach (['prorrogada', 'recebimento desfeito'] as $caso) {
            $t = $this->ativo();
            $sa = $t['sa']['client'];
            $inv = $this->renovacao($t);
            $rodada = function () use ($inv, $regua, $t): array {
                OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'like', 'dunning%')->update(['status' => 'SENT']);
                $antes = count($this->emails($t, 'dunning%'));
                foreach ([1, 5, 10, 16] as $dias) {
                    $this->vencer($inv->id, $dias);
                    $regua->run();
                    // Rodar outra vez no mesmo dia não repete o aviso.
                    $regua->run();
                }
                $this->assertSame(['SUSPENDED', 'SUSPENDED', 4], $this->situacao($t));

                return array_slice($this->emails($t, 'dunning%'), $antes);
            };
            $avisos = ['dunning-overdue-1', 'dunning-overdue-2', 'dunning-overdue-3', 'dunning-suspended'];
            $this->assertSame($avisos, $rodada(), $caso);
            if ($caso === 'prorrogada') {
                $sa->post("/superadmin/invoices/{$inv->id}/due-date", ['dueDate' => self::emDias(10)])->assertOk();
                $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
                $this->assertSame($avisos, $rodada(), $caso);
            } else {
                $sa->post("/superadmin/invoices/{$inv->id}/receive-in-cash", ['paymentDate' => B::todaySP(), 'value' => '219.00', 'notifyCustomer' => false])->assertOk();
                $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
                $sa->post("/superadmin/invoices/{$inv->id}/undo-receive-in-cash")->assertOk();
                $regua->run();
                $this->assertSame(['SUSPENDED', 'SUSPENDED', 4], $this->situacao($t));
                $this->assertSame([...$avisos, 'dunning-suspended'], $this->emails($t, 'dunning%'));
            }
        }
    }

    public function test_vencimento_prorrogado_no_provedor_chega_pelo_evento_e_pela_sincronia(): void
    {
        foreach (['evento', 'sincronia', 'divergencia'] as $via) {
            $t = $this->ativo();
            $inv = $this->renovacao($t);
            $this->vencer($inv->id, 3);
            $this->gateway()->updatePayment($inv->asaasPaymentId, ['dueDate' => self::emDias(20)]);
            if ($via === 'evento') {
                $this->evento($this->gateway()->getPayment($inv->asaasPaymentId), 'PAYMENT_UPDATED');
            } elseif ($via === 'sincronia') {
                $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/sync")->assertOk();
            } else {
                $run = ReconciliationRun::admin()->create(['scope' => 'PLATFORM', 'status' => 'DONE', 'finishedAt' => Carbon::now(), 'totals' => ['open' => 1]]);
                $item = ReconciliationItem::admin()->create(['runId' => $run->id, 'tenantId' => $t['tenant']->id, 'type' => 'STATUS_MISMATCH', 'asaasPaymentId' => $inv->asaasPaymentId, 'localRef' => $inv->id, 'status' => 'OPEN']);
                $t['sa']['client']->post("/superadmin/billing/reconciliation/items/{$item->id}/resolve", ['action' => 'APPLY_REMOTE'])->assertOk();
            }
            $inv = $this->fatura($inv->id);
            $this->assertSame(['PENDING', self::emDias(20)], [$inv->status, B::isoOf($inv->dueDate)], $via);
            $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t), $via);
        }
    }

    public function test_atualizar_a_situacao_solta_quem_ja_estava_preso_no_atraso(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        foreach (['PENDING', 'CANCELED'] as $status) {
            if ($status === 'CANCELED') {
                $this->gateway()->deletePayment($inv->asaasPaymentId);
                $inv->update(['status' => 'CANCELED']);
            }
            $this->sub($t)->update(['status' => 'PAST_DUE', 'pastDueSince' => Carbon::now(), 'dunningStage' => 2]);
            $this->tenantRow($t)->update(['status' => 'PAST_DUE']);
            $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/sync")->assertOk();
            $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t), $status);
        }
    }

    public function test_evento_de_alteracao_que_nao_muda_o_vencimento_mantem_o_atraso(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 3);
        $remote = $this->gateway()->getPayment($inv->asaasPaymentId);
        $this->evento(['status' => 'PENDING'] + $remote, 'PAYMENT_UPDATED');
        $this->evento(['dueDate' => self::emDias(5)] + $remote, 'PAYMENT_UPDATED');
        $this->assertSame('OVERDUE', $this->fatura($inv->id)->status);
        $this->assertSame('PAST_DUE', $this->tenantRow($t)->status);
    }

    public function test_quem_foi_suspenso_a_mao_continua_suspenso(): void
    {
        foreach (['ABUSE', 'DELINQUENCY'] as $motivo) {
            $t = $this->ativo();
            $inv = $this->renovacao($t);
            $this->vencer($inv->id, 3);
            $sa = $t['sa']['client'];
            $sa->post("/superadmin/tenants/{$t['tenant']->id}/suspend", ['reason' => $motivo, 'notify' => false])->assertOk();
            $sa->post("/superadmin/invoices/{$inv->id}/cancel", ['reason' => 'Dívida perdoada'])->assertOk();
            $this->assertSame(['SUSPENDED', $motivo], [$this->tenantRow($t)->status, $this->tenantRow($t)->suspendedReason]);
        }
    }

    public function test_sobrando_outra_vencida_o_atraso_continua_e_a_regua_recomeca_por_ela(): void
    {
        app(DunningService::class)->savePolicy(self::POLITICA);
        $regua = app(DunningService::class);
        $t = $this->ativo();
        $antiga = $this->renovacao($t);
        $nova = $this->avulsa($t)->json('id');
        $this->vencer($antiga->id, 14);
        $this->vencer($nova, 3);
        $regua->run();
        $this->assertSame(['PAST_DUE', 'PAST_DUE', 3], $this->situacao($t));
        OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->delete();

        $this->pagar($this->fatura($antiga->id));
        $this->assertSame(['PAST_DUE', 'PAST_DUE', 0], $this->situacao($t));
        // Sem novidade na régua: a fatura mais antiga em atraso não mudou, e a etapa dela também não.
        $regua->run();
        $this->assertSame(['dunning-overdue-1'], $this->emails($t, 'dunning%'));
        $outra = $this->avulsa($t)->json('id');
        $this->vencer($outra, 1);
        $t['sa']['client']->post("/superadmin/invoices/$outra/cancel", ['reason' => 'Emitida por engano'])->assertOk();
        $this->assertSame(['PAST_DUE', 'PAST_DUE', 1], $this->situacao($t));

        $this->vencer($nova, 10);
        $regua->run();
        $this->assertContains('dunning-overdue-3', $this->emails($t, 'dunning%'));
    }

    public function test_pagar_a_avulsa_vencida_tira_do_atraso_mesmo_sem_periodo_em_andamento(): void
    {
        $free = $this->planoFixture('FREE', '0.00');
        foreach ([3 => 'PAST_DUE', 16 => 'SUSPENDED'] as $dias => $antes) {
            $t = $this->escritorio('PROFISSIONAL') + ['sa' => $this->createSuperAdmin()];
            $this->tenantRow($t)->update(['status' => 'ACTIVE', 'trialEndsAt' => null]);
            $this->sub($t)->update(['status' => 'ACTIVE', 'planId' => $free->id, 'isComplimentary' => false, 'contractedPrice' => '0.00', 'currentPeriodStart' => Carbon::now()->subDays(60), 'currentPeriodEnd' => Carbon::now()->subDays(30)]);
            $id = $this->avulsa($t)->json('id');
            $this->vencer($id, $dias);
            app(DunningService::class)->run();
            $this->assertSame($antes, $this->tenantRow($t)->status);

            $this->pagar($this->fatura($id));
            $this->assertSame(['ACTIVE', 'ACTIVE', 0], $this->situacao($t));
        }
    }

    public function test_cartao_recusado_em_fatura_vencida_nao_tira_do_atraso(): void
    {
        $t = $this->ativo();
        $inv = $this->renovacao($t);
        $this->vencer($inv->id, 3);
        $remote = $this->gateway()->getPayment($inv->asaasPaymentId);
        $this->evento(['status' => 'AWAITING_RISK_ANALYSIS'] + $remote, 'PAYMENT_AWAITING_RISK_ANALYSIS');
        $this->assertSame('PAST_DUE', $this->tenantRow($t)->status);
        $this->evento($remote, 'PAYMENT_REPROVED_BY_RISK_ANALYSIS');
        $this->assertSame('OVERDUE', $this->fatura($inv->id)->status);
        $this->assertSame('PAST_DUE', $this->tenantRow($t)->status);
        $this->assertContains('invoice-failed', $this->emails($t));
    }

    public function test_cartao_recusado_sem_mudar_a_situacao_da_fatura_avisa_e_guarda_o_motivo(): void
    {
        $motivos = ['PAYMENT_CREDIT_CARD_CAPTURE_REFUSED' => 'Captura do cartão recusada.', 'PAYMENT_REPROVED_BY_RISK_ANALYSIS' => 'Pagamento reprovado na análise de risco.'];
        foreach ($motivos as $evento => $motivo) {
            foreach (['PENDING' => 'ACTIVE', 'OVERDUE' => 'PAST_DUE'] as $status => $escritorio) {
                $t = $this->ativo();
                $inv = $this->renovacao($t);
                if ($status === 'OVERDUE') {
                    $this->vencer($inv->id, 3);
                }
                $this->assertSame('PROCESSED', $this->evento($this->gateway()->getPayment($inv->asaasPaymentId), $evento));
                $inv = $this->fatura($inv->id);
                $this->assertSame([$status, $motivo], [$inv->status, $inv->failureReason], "$evento $status");
                $this->assertSame([$escritorio, $escritorio, 0], $this->situacao($t));
                $this->assertCount(1, $this->emails($t, 'invoice-failed'), "$evento $status");
            }
        }
    }
}
