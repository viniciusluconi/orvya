<?php

namespace Tests\Feature;

use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Estorno pelo Super Admin: resposta perdida, repetição e concorrência. */
class FaturaPlataformaEstornoTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_estorno_com_resposta_perdida_e_reconhecido_e_nao_se_repete(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        ProvedorFatura::$depois['refund'] = true;
        $r = $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '50.00', 'reason' => 'Desconto']);
        $r->assertOk();
        $this->assertSame('50.00', $r->json('refundedValue'));
        $this->assertEquals(50, $this->gateway()->getPayment($this->fatura($t['first'])->asaasPaymentId)['refundedValue']);

        // Dois estornos parciais iguais, um depois do outro, podem ser de propósito.
        $this->assertSame('100.00', $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '50.00', 'reason' => 'Outro desconto'])->json('refundedValue'));
    }

    public function test_estorno_que_o_provedor_ja_fez_e_o_painel_nao_viu_para_a_repeticao(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $pid = $this->fatura($t['first'])->asaasPaymentId;
        $this->gateway()->refund($pid, ['value' => 50]);
        $r = $sa->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '50.00', 'reason' => 'Desconto']);
        $r->assertStatus(409);
        $this->assertSame('REFUND_CHANGED', $r->json('error.code'));
        $this->assertStringContainsString('R$ 50,00', str_replace("\u{A0}", ' ', (string) $r->json('error.message')));
        $this->assertEquals(50, $this->gateway()->getPayment($pid)['refundedValue']);
        $this->assertSame('50.00', B::fixed2($this->fatura($t['first'])->refundedValue));
    }

    public function test_estorno_que_nao_chegou_ao_provedor_falha_sem_registrar_nada(): void
    {
        $t = $this->ativo();
        ProvedorFatura::$antes['refund'] = true;
        $r = $t['sa']['client']->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '50.00', 'reason' => 'Desconto']);
        $r->assertStatus(502);
        $this->assertSame('0.00', B::money2($this->fatura($t['first'])->refundedValue));
    }

    public function test_dois_estornos_ao_mesmo_tempo_nao_passam(): void
    {
        $t = $this->ativo();
        Redis::connection()->set("lock:subscription:{$t['tenant']->id}", 'outro', 'EX', 30);
        $r = $t['sa']['client']->post("/superadmin/invoices/{$t['first']}/refund", ['value' => '50.00', 'reason' => 'Desconto']);
        Redis::connection()->del("lock:subscription:{$t['tenant']->id}");
        $r->assertStatus(409);
        $this->assertSame('SUBSCRIPTION_BUSY', $r->json('error.code'));
        $this->assertEquals(0, $this->gateway()->getPayment($this->fatura($t['first'])->asaasPaymentId)['refundedValue']);
    }
}
