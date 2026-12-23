<?php

namespace Tests\Feature;

use Tests\TestCase;

/** Lista, cartões e planilha de Cobranças contam o mesmo, e o carnê aparece sempre com todas as parcelas. */
class CobrancaCarneListaTest extends TestCase
{
    use CobrancaListaFixtures;

    /** Pistas 261 e 262: o período escolhe quais carnês aparecem; a situação do carnê vem de todas as parcelas. */
    public function test_periodo_escolhe_o_carne_e_a_situacao_vem_de_todas_as_parcelas(): void
    {
        $t = $this->office();
        $c = $this->carnet($t, 3, '300.00');
        $this->transition($t, [$c['parcels'][0] => 'paid']);
        $first = ['from' => $c['due'][0], 'to' => $c['due'][0]];

        $list = $this->list($t, $first);
        $row = $list['items'][0];
        $this->assertSame(['UP_TO_DATE', 'Em dia', 'PENDING', true], [$row['status'], $row['statusLabel'], $row['group'], $row['removable']]);
        $this->assertSame(['300.00', 3, 1, $c['due'][1], $c['due'][1]], [$row['value'], $row['carnet']['parcels'], $row['carnet']['paid'], $row['carnet']['nextDueDate'], $row['dueDate']]);
        // O total é o das parcelas do período, o mesmo dos cartões.
        $this->assertSame([1, 1, '100.00'], [$list['total'], $list['chargeCount'], $list['totalValue']]);
        $this->assertSame([1, '100.00'], [$row['carnet']['matchedCount'], $row['carnet']['matchedValue']]);
        $this->assertSame([0, 0], [($none = $this->list($t, ['from' => self::day(1), 'to' => self::day(2)]))['total'], $none['existing']]);
    }

    public function test_o_cartao_e_a_lista_que_ele_abre_contam_as_mesmas_cobrancas(): void
    {
        $t = $this->office();
        $partial = $this->carnet($t, 4, '400.00');
        $done = $this->carnet($t, 2, '100.00');
        $slip = (int) $this->charge($t)['id'];
        $this->charge($t, ['value' => '70.00']);
        $this->transition($t, [$partial['parcels'][0] => 'paid', $partial['parcels'][1] => 'paid', $partial['parcels'][2] => 'unpaid', $done['parcels'][0] => 'paid', $done['parcels'][1] => 'settled', $slip => 'paid']);
        foreach ([[], ['from' => $partial['due'][0], 'to' => $partial['due'][1]]] as $period) {
            $summary = $t['client']->get('/financial/charges/summary?'.http_build_query(['accountId' => $t['id']] + $period))->assertStatus(200)->json('groups');
            foreach (['RECEIVED', 'PENDING', 'OVERDUE'] as $group) {
                $list = $this->list($t, ['status' => $group] + $period);
                $this->assertSame([$summary[$group]['count'], $summary[$group]['value']], [$list['chargeCount'], $list['totalValue']], $group.json_encode($period));
                $sheet = $this->sheet($t, ['status' => $group] + $period);
                $this->assertCount($summary[$group]['count'], $sheet, $group);
            }
        }
        // Dois carnês e um boleto trazem as cinco cobranças recebidas; o carnê incompleto segue Atrasado.
        $received = $this->list($t, ['status' => 'RECEIVED']);
        $this->assertSame([3, 5], [$received['total'], $received['chargeCount']]);
        $this->assertSame(['OVERDUE', 2, '200.00'], (static fn ($r) => [$r['status'], $r['carnet']['matchedCount'], $r['carnet']['matchedValue']])(collect($received['items'])->firstWhere('id', 'carnet:'.$partial['id'])));
        $this->assertSame('PAID', collect($received['items'])->firstWhere('id', 'carnet:'.$done['id'])['status']);
    }

    public function test_planilha_traz_cada_parcela_do_periodo_com_a_propria_situacao(): void
    {
        $t = $this->office();
        $c = $this->carnet($t, 3, '300.00');
        $this->transition($t, [$c['parcels'][0] => 'paid']);
        $rows = $this->sheet($t, ['from' => $c['due'][0], 'to' => $c['due'][1], 'sort' => 'dueDate', 'dir' => 'asc']);
        $this->assertSame([['1', '100,00', 'Recebida'], ['2', '100,00', 'Aguardando pagamento']], array_map(static fn ($r) => [$r['Parcela'], $r['Valor'], $r['Situação']], $rows));
        // O relatório conta as mesmas linhas que a planilha traz.
        $preview = $t['client']->get('/reports/charges/count?'.http_build_query(['filters' => json_encode(['accountId' => $t['id']])]));
        $this->assertSame(3, $preview->json('count'), $preview->getContent());
    }

    /** 02-1b-01 e 02-T1-33: parcela que passou do prazo de pagamento não deixa o carnê "Em dia". */
    public function test_carne_sem_parcela_em_aberto_e_nao_quitado_aparece_como_expirado(): void
    {
        $t = $this->office();
        $all = $this->carnet($t, 3, '300.00');
        $some = $this->carnet($t, 2, '100.00');
        $live = $this->carnet($t, 2, '100.00');
        $late = $this->carnet($t, 3, '300.00');
        $this->transition($t, array_fill_keys($all['parcels'], 'expired') + [$some['parcels'][0] => 'paid', $some['parcels'][1] => 'expired', $live['parcels'][0] => 'expired', $late['parcels'][0] => 'expired', $late['parcels'][1] => 'unpaid']);
        $expected = [[$all, 'EXPIRED', 'Expirado', null, 0, false], [$some, 'EXPIRED', 'Expirado', null, 1, false], [$live, 'UP_TO_DATE', 'Em dia', 'PENDING', 0, true], [$late, 'OVERDUE', 'Atrasado', 'OVERDUE', 0, true]];
        $rows = collect($this->list($t)['items'])->keyBy('id');
        foreach ($expected as [$c, $status, $label, $group, $paid, $removable]) {
            $row = $rows["carnet:{$c['id']}"];
            $this->assertSame([$status, $label, $group, $paid, $removable], [$row['status'], $row['statusLabel'], $row['group'], $row['carnet']['paid'], $row['removable']]);
            $panel = $t['client']->get("/financial/charges/carnets/{$c['id']}?accountId={$t['id']}")->assertStatus(200)->json();
            $this->assertSame([$status, $label, $paid], [$panel['status'], $panel['statusLabel'], $panel['paid']]);
        }
        $this->assertSame([], array_diff(["carnet:{$all['id']}", "carnet:{$some['id']}"], array_column($this->list($t, ['status' => 'OTHER'])['items'], 'id')));
        $this->assertNotContains("carnet:{$all['id']}", array_column($this->list($t, ['status' => 'PENDING'])['items'], 'id'));
        $parcels = $t['client']->get("/financial/charges/carnets/{$some['id']}?accountId={$t['id']}")->json('parcels');
        $this->assertSame(['Recebida', 'Expirada'], array_column($parcels, 'statusLabel'));
    }

    public function test_carne_cancelado_e_estornado(): void
    {
        $t = $this->office();
        $c = $this->carnet($t, 2, '100.00');
        $this->transition($t, [$c['parcels'][0] => 'paid', $c['parcels'][1] => 'refunded']);
        $this->assertSame(['CLOSED', 'Encerrado', null], (static fn ($r) => [$r['status'], $r['statusLabel'], $r['group']])($this->list($t)['items'][0]));
        $canceled = $this->carnet($t, 2, '100.00');
        $panel = $t['client']->post("/financial/charges/carnets/{$canceled['id']}/cancel", ['accountId' => $t['id']])->assertStatus(200)->json();
        $this->assertSame(['CANCELED', 'Cancelado', ['Cancelada', 'Cancelada']], [$panel['status'], $panel['statusLabel'], array_column($panel['parcels'], 'statusLabel')]);
        $one = $t['client']->get("/financial/charges/{$canceled['parcels'][0]}/detail?accountId={$t['id']}")->assertStatus(200)->json('charge');
        $this->assertSame('Cancelada', $one['statusLabel']);
    }
}
