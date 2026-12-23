<?php

namespace Tests\Feature;

use Tests\TestCase;

/** O que o formulário de atividade pede ao servidor: títulos, documentos no histórico, recorrência e lista. */
class Lote03FormularioTest extends TestCase
{
    use ActivitiesHelpers;

    public function test_titulo_com_porcentagem_ou_sublinhado_so_repete_o_igual(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $c->post('/activity-title-items/TASK', ['name' => 'Pagar 50% da guia'])->assertCreated();
        $id = $c->post('/activity-title-items/TASK', ['name' => 'Pagar 50%'])->assertCreated()->json('id');
        $c->post('/activity-title-items/TASK', ['name' => 'Guia A1'])->assertCreated();
        $c->put("/activity-title-items/TASK/$id", ['name' => 'Guia A_'])->assertOk();
        $c->post('/activity-title-items/TASK', ['name' => 'pagar 50% DA GUIA'])->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.message', 'Já existe um item com este nome nesta tabela.');
    }
}
