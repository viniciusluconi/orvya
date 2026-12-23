<?php

namespace Tests\Feature;

use Tests\TestCase;

/** Listas de "A faturar" e "Faturas emitidas". */
class FaturasListaTest extends TestCase
{
    use FinancialFixtures;

    public function test_busca_por_numero_maior_que_o_da_coluna_devolve_lista_vazia(): void
    {
        $s = $this->office();
        foreach (['2147483648', '12345678901', '99999999999999999999999'] as $q) {
            $s['client']->get("/financial/bills?q=$q")->assertOk()->assertJsonPath('count', 0);
        }
        $s['client']->get('/financial/bills?q=2147483647')->assertOk();
    }

    public function test_cliente_na_lixeira_continua_a_faturar_mas_vem_marcado(): void
    {
        $s = $this->billable();
        $this->assertFalse($s['client']->get('/financial/to-bill')->json('items.0.clientDeleted'));
        $s['client']->del("/contacts/{$s['contact']->id}")->assertNoContent();
        $list = $s['client']->get('/financial/to-bill')->assertOk();
        $list->assertJsonPath('items.0.clientDeleted', true)->assertJsonPath('totals.total', '1700.00');
        $this->assertStringContainsString('Lixeira', $s['client']->get("/financial/to-bill/{$s['contact']->id}")->assertStatus(404)->json('error.message'));
        $refused = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][0]['id']], 'dueDate' => self::today()])->assertStatus(422);
        $this->assertStringContainsString('Lixeira', $refused->json('error.details.fieldErrors.0.message'));
    }
}
