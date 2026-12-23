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

    public function test_percentual_ou_minimo_em_branco_e_recusado(): void
    {
        $c = $this->office()['client'];
        $save = static fn (array $tax) => $c->put('/office/billing-settings', ['nextInvoiceNumber' => 1, 'taxes' => [['name' => 'ISS'] + $tax], 'simplesNacional' => false]);
        $required = static fn (string ...$fields) => array_map(static fn (string $f) => ['path' => "taxes.0.$f", 'message' => 'Obrigatório'], $fields);
        $save(['pct' => '', 'minRetention' => ''])->assertStatus(422)->assertJsonPath('error.details.fieldErrors', $required('pct', 'minRetention'));
        $save(['pct' => null, 'minRetention' => ' '])->assertStatus(422)->assertJsonPath('error.details.fieldErrors', $required('pct', 'minRetention'));
        $save(['pct' => '2.5', 'minRetention' => 0])->assertOk()->assertJsonPath('taxes.0.pct', 2.5)->assertJsonPath('taxes.0.minRetention', 0);
    }
}
