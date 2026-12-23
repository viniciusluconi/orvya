<?php

namespace Tests\Feature;

use Tests\TestCase;

/** Lista de lançamentos: páginas sem repetir nem pular linha, número da fatura. */
class LancamentosListaTest extends TestCase
{
    use FinancialFixtures;

    public function test_paginacao_nao_repete_nem_pula_as_pernas_das_transferencias(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $bank = $c->post('/financial/accounts', ['name' => 'Banco', 'kind' => 'OTHER'])->json('id');
        for ($i = 0; $i < 60; $i++) {
            $c->post('/financial/transfers', ['fromAccountId' => $o['defaultAccount']['id'], 'toAccountId' => $bank, 'date' => self::today(), 'value' => '1', 'description' => "T$i", 'responsibleId' => $o['user']->id])->assertStatus(201);
        }
        foreach ([7, 11, 33, 51] as $limit) {
            $ids = [];
            $cursor = null;
            do {
                $page = $c->get("/financial/entries?limit=$limit".($cursor ? '&cursor='.rawurlencode($cursor) : ''))->json();
                array_push($ids, ...array_column($page['items'], 'id'));
                $cursor = $page['nextCursor'];
            } while ($cursor);
            $this->assertSame([120, 120], [count($ids), count(array_unique($ids))], "limite $limit");
        }
    }

    public function test_lista_traz_o_numero_da_fatura(): void
    {
        $s = $this->billable();
        $bill = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][0]['id']], 'dueDate' => self::today()])->json();
        $s['client']->put("/financial/entries/{$bill['entryId']}", ['description' => 'Texto próprio'])->assertOk();
        $s['client']->post('/financial/entries', ['direction' => 'IN', 'dueDate' => self::today(), 'counterpartId' => $s['contact']->id, 'description' => 'Sem fatura', 'value' => '1', 'categoryId' => self::cat($s, 'Honorários')['id'], 'accountId' => $s['defaultAccount']['id']])->assertStatus(201);
        $items = collect($s['client']->get('/financial/entries')->json('items'))->keyBy('description');
        $this->assertSame(['id' => $bill['id'], 'number' => $bill['number'], 'status' => 'OPEN'], $items['Texto próprio']['bill']);
        $this->assertNull($items['Sem fatura']['bill']);
    }
}
