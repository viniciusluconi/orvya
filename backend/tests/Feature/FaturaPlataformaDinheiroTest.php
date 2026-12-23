<?php

namespace Tests\Feature;

use App\Models\OutboundMessage;
use App\Models\PlatformInvoice;
use App\Modules\Subscription\BillingUtil as B;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** Recebimento em dinheiro: aviso só quando pedido, valor recebido e desfazer. */
class FaturaPlataformaDinheiroTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_receber_em_dinheiro_so_avisa_quando_pedido_e_com_o_valor_recebido(): void
    {
        foreach ([false, true] as $avisa) {
            $t = $this->ativo();
            $inv = $this->renovacao($t);
            OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->delete();
            $r = $t['sa']['client']->post("/superadmin/invoices/{$inv->id}/receive-in-cash", ['paymentDate' => B::todaySP(), 'value' => '100.00', 'notifyCustomer' => $avisa]);
            $r->assertOk();
            $this->assertSame(['RECEIVED_IN_CASH', '219.00', '100.00'], [$r->json('status'), $r->json('value'), $r->json('receivedValue')]);
            // O provedor também manda o aviso dele, que não pode desfazer a escolha.
            $this->evento($this->gateway()->getPayment($inv->asaasPaymentId), 'PAYMENT_RECEIVED');
            $mail = OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'invoice-paid')->get();
            $this->assertCount($avisa ? 1 : 0, $mail);
            if ($avisa) {
                $texto = str_replace("\u{A0}", ' ', (string) $mail[0]->payload['text']);
                $this->assertStringContainsString('R$ 100,00', $texto);
                $this->assertStringNotContainsString('pelo provedor', $texto);
            }
            $lista = $t['sa']['client']->get("/superadmin/invoices?tenantId={$t['tenant']->id}&status=RECEIVED_IN_CASH");
            $this->assertSame('100.00', $lista->json('totals.paid'));
            $this->assertNull($t['sa']['client']->post("/superadmin/invoices/{$inv->id}/undo-receive-in-cash")->json('receivedValue'));
        }
    }

    public function test_desfazer_o_recebimento_em_dinheiro_devolve_o_periodo(): void
    {
        $t = $this->ativo();
        $antes = [B::isoOf($this->sub($t)->currentPeriodStart), B::isoOf($this->sub($t)->currentPeriodEnd)];
        $inv = $this->renovacao($t);
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/invoices/{$inv->id}/receive-in-cash", ['paymentDate' => B::todaySP(), 'value' => '219.00', 'notifyCustomer' => false])->assertOk();
        $this->assertNotSame($antes[1], B::isoOf($this->sub($t)->currentPeriodEnd));
        $sa->post("/superadmin/invoices/{$inv->id}/undo-receive-in-cash")->assertOk();
        $this->assertSame($antes, [B::isoOf($this->sub($t)->currentPeriodStart), B::isoOf($this->sub($t)->currentPeriodEnd)]);

        // Cancelar depois disso não cobra a renovação reaberta.
        $c = $t['client']->post('/subscription/cancel', ['reason' => 'Encerrando']);
        $this->assertSame($antes[1], substr((string) $c->json('cancelAt'), 0, 10));
        $this->assertSame('CANCELED', $this->fatura($inv->id)->status);
        $this->assertSame(0, PlatformInvoice::admin()->where('tenantId', $t['tenant']->id)->whereIn('status', B::OPEN_STATUSES)->count());
    }

    public function test_desfazer_uma_renovacao_antiga_nao_mexe_no_periodo_da_seguinte(): void
    {
        $t = $this->ativo();
        $sa = $t['sa']['client'];
        $primeira = $this->renovacao($t);
        $sa->post("/superadmin/invoices/{$primeira->id}/receive-in-cash", ['paymentDate' => B::todaySP(), 'value' => '219.00'])->assertOk();
        $this->pagar($this->gerarRenovacao($t, B::isoOf($this->sub($t)->currentPeriodEnd)));
        $fim = B::isoOf($this->sub($t)->currentPeriodEnd);
        $sa->post("/superadmin/invoices/{$primeira->id}/undo-receive-in-cash")->assertOk();
        $this->assertSame($fim, B::isoOf($this->sub($t)->currentPeriodEnd));
    }
}
