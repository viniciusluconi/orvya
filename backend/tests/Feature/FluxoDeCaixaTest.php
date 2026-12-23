<?php

namespace Tests\Feature;

use Tests\TestCase;

/** Saldos do fluxo de caixa: virada do ano, valor pago no provedor e início da conta, sempre batendo com o saldo das contas. */
class FluxoDeCaixaTest extends TestCase
{
    use FinancialFixtures;

    /** @param array<string, mixed> $o @param array<string, mixed> $data */
    private function entry(array $o, array $data): array
    {
        return $o['client']->post('/financial/entries', $data + [
            'direction' => 'IN', 'description' => 'Lançamento', 'counterpartId' => $o['contact']->id,
            'accountId' => $o['defaultAccount']['id'], 'categoryId' => self::cat($o, 'Honorários')['id'],
        ])->assertStatus(201)->json();
    }

    /** @param array<string, mixed> $o @return array<string, mixed> */
    private function flow(array $o, int $year, string $filter = ''): array
    {
        return $o['client']->get("/financial/cash-flow?year=$year$filter")->assertOk()->json();
    }

    public function test_o_saldo_previsto_atravessa_a_virada_do_ano_com_o_que_ficou_em_aberto(): void
    {
        $o = $this->office();
        $year = (int) substr(self::today(), 0, 4);
        $account = $o['defaultAccount']['id'];
        $o['client']->put("/financial/accounts/$account", ['name' => 'Conta padrão', 'kind' => 'OTHER', 'isDefault' => true, 'isActive' => true, 'openingBalance' => '1000'])->assertOk();
        $this->entry($o, ['dueDate' => ($year - 2).'-05-10', 'value' => '70']);
        $this->entry($o, ['dueDate' => "$year-12-30", 'value' => '5000']);
        $this->entry($o, ['direction' => 'OUT', 'dueDate' => "$year-12-20", 'value' => '400', 'categoryId' => self::cat($o, 'Aluguel')['id']]);
        // Baixado no ano seguinte: entra uma vez só, no mês da baixa.
        $this->entry($o, ['dueDate' => "$year-12-15", 'value' => '30', 'settled' => true, 'settledAt' => ($year + 1).'-01-05']);

        $december = $this->flow($o, $year)['closingBalance'][11];
        $next = $this->flow($o, $year + 1);
        $this->assertSame(['realized' => '1000.00', 'forecast' => '5670.00'], $december);
        $this->assertSame($december, $next['openingBalance'][0], 'janeiro abre com o saldo final de dezembro');
        $this->assertSame(['realized' => '1030.00', 'forecast' => '5700.00'], $next['closingBalance'][11]);
        $accounts = $o['client']->get('/financial/accounts')->json();
        $this->assertSame($accounts[0]['forecastBalance'], $next['closingBalance'][11]['forecast'], 'o mesmo previsto das contas');

        // O mesmo com filtro de conta, e nada do ano anterior num centro de custo sem lançamentos.
        $this->assertSame($december, $this->flow($o, $year + 1, "&accountIds=$account")['openingBalance'][0]);
        $center = $o['client']->get('/financial/cost-centers')->json('0.id');
        $this->assertSame('0.00', $this->flow($o, $year + 1, "&costCenterIds=$center")['openingBalance'][0]['forecast']);
    }

    public function test_o_saldo_inicial_entra_no_mes_do_inicio_da_conta(): void
    {
        $o = $this->office();
        $year = (int) substr(self::today(), 0, 4);
        $account = $o['client']->post('/financial/accounts', ['name' => 'Banco', 'kind' => 'OTHER', 'openingBalance' => '5000', 'startDate' => "$year-06-15"])->assertStatus(201)->json();
        $o['client']->post('/financial/accounts', ['name' => 'Sem início', 'kind' => 'OTHER', 'openingBalance' => '10'])->assertStatus(201);
        $realized = fn (int $y, string $filter = '') => array_column($this->flow($o, $y, $filter)['openingBalance'], 'realized');

        $this->assertSame(array_fill(0, 12, '10.00'), $realized($year - 1), 'antes do início só a conta sem data');
        $this->assertSame([...array_fill(0, 5, '10.00'), ...array_fill(0, 7, '5010.00')], $realized($year));
        $this->assertSame([...array_fill(0, 5, '0.00'), ...array_fill(0, 7, '5000.00')], $realized($year, "&accountIds={$account['id']}"));
        $this->assertSame('5010.00', $realized($year + 1)[0]);
        $this->assertSame('5010.00', $this->flow($o, $year)['closingBalance'][11]['forecast']);
        $this->assertSame('5000.00', $account['balance'], 'o saldo da conta não depende do início');
    }
}
