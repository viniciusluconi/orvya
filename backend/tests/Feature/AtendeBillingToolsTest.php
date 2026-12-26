<?php

namespace Tests\Feature;

use App\Models\PlatformInvoice;
use App\Modules\SupportMcp\AtendePreviews;

/** Plano e cobranças pelo atendimento, com o provedor simulado: prévia com valores, uma execução só e nada de estorno. */
class AtendeBillingToolsTest extends AtendeTestCase
{
    use PlanosFixtures;

    public function test_contrata_manda_a_segunda_via_e_cancela_o_pedido(): void
    {
        $office = $this->trial();
        $talk = $this->signedIn($office['user']->id);
        $order = ['plano' => 'PROFISSIONAL', 'forma_de_pagamento' => 'pix'];
        $this->assertStringContainsString('CPF ou CNPJ', $this->refused('orvya_alterar_plano', $order, $talk));
        $this->confirmed('orvya_atualizar_dados_da_conta', ['documento' => '52998224725'], $talk);
        $card = $this->ok('orvya_alterar_plano', ['forma_de_pagamento' => 'cartao'] + $order, $talk);
        $this->assertStringEndsWith('/app/plan', $card['pagina']);

        $preview = $this->ok('orvya_alterar_plano', $order, $talk);
        $this->assertStringContainsString('R$', $preview['previa']['valor']);
        $this->assertNotEmpty($preview['previa']['vencimento']);
        $this->assertSame('TRIAL', $this->sub($office)->status);
        $this->travel(AtendePreviews::MIN_SECONDS + 1)->seconds();
        $answer = $this->next($talk);
        $done = $this->ok('orvya_confirmar', [], $answer);
        $this->refused('orvya_confirmar', [], $answer);
        $this->assertSame('PENDING_PAYMENT', $this->sub($office)->status);
        $this->assertSame(1, PlatformInvoice::admin()->where('tenantId', $office['tenant']->id)->count());
        $this->assertStringContainsString('aguardando pagamento', $this->refused('orvya_alterar_plano', $order, $talk));

        $this->assertSame($done['cobranca_id'], $this->ok('orvya_cobrancas', [], $talk)['cobrancas'][0]['id']);
        $this->assertNotEmpty($this->ok('orvya_segunda_via', ['cobranca_id' => $done['cobranca_id']], $talk)['pix_copia_e_cola']);
        $this->assertStringContainsString('não encontrada', $this->refused('orvya_segunda_via', ['cobranca_id' => $done['cobranca_id']], $this->signedIn($this->trial()['user']->id)));
        $this->confirmed('orvya_cancelar_pedido', [], $talk);
        $this->assertNotSame('PENDING_PAYMENT', $this->sub($office)->status);
    }

    public function test_muda_o_plano_cancela_e_desfaz(): void
    {
        $office = $this->ativo();
        $talk = $this->signedIn($office['user']->id);
        $preview = $this->ok('orvya_alterar_plano', ['plano' => 'BUSINESS'], $talk);
        $this->assertSame('agora', $preview['previa']['quando']);
        $this->assertStringContainsString('R$', $preview['previa']['cobrado_agora']);
        $this->assertSame('PROFISSIONAL', $this->sub($office)->plan->code);
        $this->confirmed('orvya_alterar_plano', ['plano' => 'BUSINESS'], $talk);
        $this->assertSame('BUSINESS', $this->sub($office)->plan->code);

        $this->confirmed('orvya_trocar_forma_de_pagamento', ['forma_de_pagamento' => 'boleto'], $talk);
        $this->assertSame('BOLETO', $this->sub($office)->billingType);
        $this->confirmed('orvya_cancelar_plano', ['motivo' => 'Custo'], $talk);
        $this->assertNotNull($this->sub($office)->cancelAt);
        $this->refused('orvya_cancelar_plano', [], $talk);
        $this->confirmed('orvya_desfazer_cancelamento', [], $talk);
        $this->assertNull($this->sub($office)->cancelAt);
        $this->refused('orvya_desistir_da_mudanca', [], $talk);
    }

    public function test_plano_menor_fica_para_o_vencimento_e_da_para_desistir(): void
    {
        $office = $this->ativo('BUSINESS');
        $talk = $this->signedIn($office['user']->id);
        $preview = $this->ok('orvya_alterar_plano', ['plano' => 'PROFISSIONAL'], $talk);
        $this->assertStringContainsString('próximo vencimento', $preview['previa']['quando']);
        $this->assertSame('nada', $preview['previa']['cobrado_agora']);
        $this->confirmed('orvya_alterar_plano', ['plano' => 'PROFISSIONAL'], $talk);
        $this->assertNotNull($this->sub($office)->pendingPlanId);
        $this->confirmed('orvya_desistir_da_mudanca', [], $talk);
        $this->assertNull($this->sub($office)->pendingPlanId);
    }

    public function test_cortesia_fica_para_a_equipe(): void
    {
        $office = $this->escritorio();
        $this->assertStringContainsString('equipe', $this->refused('orvya_alterar_plano', ['plano' => 'BUSINESS'], $this->signedIn($office['user']->id)));
    }

    public function test_confere_um_pagamento(): void
    {
        $office = $this->ativo();
        $paid = $this->ok('orvya_conferir_pagamento', ['cobranca_id' => $office['first']], $this->signedIn($office['user']->id));
        $this->assertSame('paga', $paid['cobranca']['situacao']);
        $this->assertStringContainsString('não está em aberto', $this->refused('orvya_segunda_via', ['cobranca_id' => $office['first']], $this->signedIn($office['user']->id)));
    }
}
