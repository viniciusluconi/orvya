<?php

namespace Tests\Feature;

use Tests\TestCase;

/** Dados do faturamento: limites que o banco aceita e campo em branco recusado em vez de virar zero. */
class FaturamentoConfiguracoesTest extends TestCase
{
    use FinancialFixtures;

    public function test_numero_da_proxima_fatura_tem_limite_com_mensagem(): void
    {
        $c = $this->office()['client'];
        $save = static fn (mixed $number) => $c->put('/office/billing-settings', ['nextInvoiceNumber' => $number, 'taxes' => [], 'simplesNacional' => false]);
        $save(20261223001)->assertStatus(422)->assertJsonPath('error.details.fieldErrors', [['path' => 'nextInvoiceNumber', 'message' => 'Informe um número de até 2.147.483.647']]);
        $save(2026122301)->assertOk()->assertJsonPath('nextInvoiceNumber', 2026122301);
    }
}
