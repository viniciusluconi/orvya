<?php

namespace Tests\Feature;

use App\Models\PlatformInvoice;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\InvoicesAdminService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Avulsa que nunca foi emitida, ou cuja resposta se perdeu. */
class FaturaPlataformaEmissaoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_avulsa_que_nunca_chegou_ao_provedor_pode_ser_cancelada_depois_do_prazo(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        ProvedorFatura::$antes['createPayment'] = true;
        $id = $this->avulsa($t)->json('id');
        $this->assertNull($this->fatura($id)->asaasPaymentId);
        $cedo = $sa->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu']);
        $cedo->assertStatus(409);
        $this->assertSame('ISSUANCE_VERIFYING', $cedo->json('error.code'));

        PlatformInvoice::admin()->where('id', $id)->update(['createdAt' => Carbon::now()->subMinutes(InvoicesAdminService::ISSUANCE_WINDOW_MINUTES + 1)]);
        $sync = $sa->post("/superadmin/invoices/$id/sync");
        $sync->assertOk();
        $this->assertStringContainsString('não encontrou', (string) $sync->json('failureReason'));
        $r = $sa->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu']);
        $r->assertOk();
        $this->assertSame(['CANCELED', 'FAILED'], [$r->json('status'), $r->json('issuanceStatus')]);
        // Sem a emissão fantasma, o escritório consegue encerrar a assinatura.
        $sa->post("/superadmin/subscriptions/{$this->sub($t)->id}/cancel", ['when' => 'NOW', 'reason' => 'Encerrando'])->assertOk();
    }

    public function test_avulsa_emitida_com_resposta_perdida_e_cancelada_tambem_no_provedor(): void
    {
        $t = $this->ativo();
        ProvedorFatura::$depois['createPayment'] = true;
        $id = $this->avulsa($t)->json('id');
        $this->assertNull($this->fatura($id)->asaasPaymentId);
        $this->assertSame('CANCELED', $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Desistência'])->json('status'));
        $this->assertTrue($this->gateway()->getPayment($this->fatura($id)->asaasPaymentId)['deleted']);
    }

    public function test_emissao_que_aparece_depois_de_cancelada_volta_a_ficar_em_aberto(): void
    {
        $t = $this->ativo();
        ProvedorFatura::$antes['createPayment'] = true;
        $id = $this->avulsa($t)->json('id');
        PlatformInvoice::admin()->where('id', $id)->update(['createdAt' => Carbon::now()->subHour()]);
        $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu'])->assertOk();
        $pay = $this->gateway()->createPayment(['customer' => $this->sub($t)->asaasCustomerId, 'billingType' => 'PIX', 'value' => 500, 'dueDate' => self::emDias(3), 'externalReference' => "inv:$id"]);
        $this->evento(['deleted' => true] + $pay, 'PAYMENT_CREATED');
        $this->assertSame('CANCELED', $this->fatura($id)->status);
        PlatformInvoice::admin()->where('id', $id)->update(['asaasPaymentId' => null]);
        $this->evento($pay, 'PAYMENT_CREATED');
        $this->assertSame('PENDING', $this->fatura($id)->status);
    }

    public function test_proporcional_encerrada_sem_emissao_e_refeita_volta_a_ser_cobrada(): void
    {
        $t = $this->ativo();
        $troca = ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'];
        ProvedorFatura::$antes['createPayment'] = true;
        $t['client']->post('/subscription/change-plan', $troca)->assertStatus(502);
        // A troca que falhou já deixa o ajuste encerrado: não há o que o Super Admin cancelar.
        $id = PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->where('kind', 'PRORATION')->firstOrFail()->id;
        $this->assertSame('CANCELED', $this->fatura($id)->status);
        $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Não saiu'])->assertStatus(409);

        $r = $t['client']->post('/subscription/change-plan', $troca);
        $r->assertOk();
        $this->assertSame(['BUSINESS', 'PENDING'], [$this->sub($t)->plan->code, $r->json('prorationInvoice.status')]);
        $inv = $this->fatura($r->json('prorationInvoice.id'));
        $this->assertSame([null, null], [$inv->canceledAt, $inv->failureReason]);
        $this->vencer($inv->id, 2);
        $this->assertSame(['PAST_DUE', 'PAST_DUE', 0], $this->situacao($t));
    }

    /** Cobrança repetida da mesma fatura (a resposta da primeira emissão se perdeu): o que acontece com ela não muda a que vale. */
    public function test_aviso_de_outra_cobranca_da_mesma_fatura_nao_muda_a_que_esta_valendo(): void
    {
        $t = $this->ativo();
        $id = $this->avulsa($t)->json('id');
        $atual = $this->fatura($id)->asaasPaymentId;
        $gw = $this->gateway();
        $outra = $gw->createPayment(['customer' => $this->sub($t)->asaasCustomerId, 'billingType' => 'PIX', 'value' => 700, 'dueDate' => self::emDias(-2)])['id'];
        $gw->mutateSilently($outra, ['externalReference' => "inv:$id"]);
        $aviso = fn (string $evento, array $x = []) => $this->evento($x + $gw->getPayment($outra), $evento);
        foreach ([['PAYMENT_CREATED', []], ['PAYMENT_UPDATED', []], ['PAYMENT_OVERDUE', ['status' => 'OVERDUE']], ['PAYMENT_DELETED', ['status' => 'DELETED', 'deleted' => true]]] as [$evento, $x]) {
            $this->assertSame('IGNORED', $aviso($evento, $x), $evento);
            $f = $this->fatura($id);
            $this->assertSame([$atual, 'PENDING', '500.00'], [$f->asaasPaymentId, $f->status, B::fixed2($f->value)], $evento);
        }
        $this->assertSame('ACTIVE', $this->sub($t)->status);

        // Cancelada pelo Super Admin, também não volta.
        $t['sa']['client']->post("/superadmin/invoices/$id/cancel", ['reason' => 'Desistência'])->assertOk();
        $aviso('PAYMENT_RESTORED');
        $this->assertSame('CANCELED', $this->fatura($id)->status);
        // O dinheiro que entrou por ela conta: o escritório pagou esta fatura.
        $this->assertSame('PROCESSED', $aviso('PAYMENT_RECEIVED', ['status' => 'RECEIVED', 'paymentDate' => B::todaySP()]));
        $this->assertSame([$atual, 'RECEIVED'], [$this->fatura($id)->asaasPaymentId, $this->fatura($id)->status]);
    }
}
