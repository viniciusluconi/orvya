<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\OutboundMessage;
use Tests\TestCase;

require_once __DIR__.'/FaturaPlataformaFixtures.php';

/** E-mails da fatura nova e do reenvio. */
class FaturaPlataformaAvisosTest extends TestCase
{
    use FaturaPlataformaFixtures;

    public function test_avulsa_e_proporcional_avisam_o_escritorio_uma_vez_respeitando_a_preferencia(): void
    {
        $t = $this->ativo();
        $this->assertSame(['invoice-created'], $this->emails($t, 'invoice-created'));
        OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->delete();
        $avulsa = $this->avulsa($t);
        $pay = $this->gateway()->getPayment($avulsa->json('asaasPaymentId'));
        $this->evento($pay, 'PAYMENT_CREATED');
        $this->evento($pay, 'PAYMENT_CREATED');
        $this->assertCount(1, $this->emails($t, 'invoice-created'));
        $texto = (string) OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('template', 'invoice-created')->first()->payload['text'];
        $this->assertStringContainsString('Implantação', $texto);

        $pro = $t['client']->post('/subscription/change-plan', ['planCode' => 'BUSINESS', 'cycle' => 'MONTHLY'])->json('prorationInvoice');
        $this->evento($this->gateway()->getPayment($pro['asaasPaymentId']), 'PAYMENT_CREATED');
        $this->assertCount(2, $this->emails($t, 'invoice-created'));

        // A primeira fatura da contratação segue sem e-mail: a pessoa está na tela de pagamento.
        $novo = $this->trial();
        $id = $novo['client']->post('/subscription/checkout', $this->corpo())->json('invoice.id');
        $this->evento($this->gateway()->getPayment($this->fatura($id)->asaasPaymentId), 'PAYMENT_CREATED');
        $this->assertSame([], $this->emails($novo, 'invoice-created'));

        $settings = app(SettingsService::class);
        $antes = $settings->get('billing.general', []);
        $settings->set('billing.general', ['sendInvoiceEmails' => false] + (is_array($antes) ? $antes : []));
        try {
            $this->evento($this->gateway()->getPayment($this->avulsa($t)->json('asaasPaymentId')), 'PAYMENT_CREATED');
            $this->assertCount(2, $this->emails($t, 'invoice-created'));
        } finally {
            $settings->set('billing.general', $antes);
        }
    }

    public function test_reenvio_do_boleto_traz_a_linha_digitavel(): void
    {
        $t = $this->ativo('PROFISSIONAL', 'MONTHLY', 'BOLETO');
        $inv = $this->renovacao($t);
        $sa = $t['sa']['client'];
        $sa->post("/superadmin/invoices/{$inv->id}/resend", ['to' => ['boleto@teste.local']])->assertStatus(204);
        $texto = (string) OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('to', 'boleto@teste.local')->firstOrFail()->payload['text'];
        $linha = $this->gateway()->identificationField($inv->asaasPaymentId)['identificationField'];
        $this->assertStringContainsString($linha, $texto);

        $pix = $this->avulsa($t)->json('id');
        $sa->post("/superadmin/invoices/$pix/resend", ['to' => ['pix@teste.local']])->assertStatus(204);
        $this->assertStringNotContainsString('Linha digitável', (string) OutboundMessage::admin()->where('tenantId', $t['tenant']->id)->where('to', 'pix@teste.local')->firstOrFail()->payload['text']);
    }
}
