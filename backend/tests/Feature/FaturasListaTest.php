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
}
