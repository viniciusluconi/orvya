<?php

namespace Tests\Feature;

use App\Models\Matter;
use Tests\TestCase;

class KanbanTest extends TestCase
{
    use ActivitiesHelpers;

    public function test_quadro_padrao_com_3_colunas_existe_e_e_protegido(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->defaultBoard($tenant->id);
        $boards = $c->get('/kanban/boards');
        $boards->assertOk();
        $default = array_values(array_filter($boards->json(), static fn ($b) => $b['isDefault']))[0];
        $this->assertSame(['A Fazer', 'Fazendo', 'Concluído'], array_column($default['columns'], 'name'));
        $this->assertSame('DONE', $default['columns'][2]['mapsToStatus']);
        $c->put("/kanban/boards/{$default['id']}", ['name' => 'Outro'])->assertStatus(403);
        $c->del("/kanban/boards/{$default['id']}")->assertStatus(403);
    }

    public function test_cria_quadro_padrao_de_3_colunas_edita_e_exclui(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $bad = $c->post('/kanban/boards', ['name' => str_repeat('x', 31), 'columns' => [['name' => str_repeat('y', 26), 'position' => 1]]]);
        $bad->assertStatus(422);
        $paths = array_column($bad->json('error.details.fieldErrors'), 'path');
        $this->assertContains('name', $paths);
        $this->assertContains('columns.0.name', $paths);
        $default = $c->post('/kanban/boards', ['name' => 'Contencioso']);
        $default->assertStatus(201);
        $this->assertCount(3, $default->json('columns'));
        $b = $c->post('/kanban/boards', ['name' => 'Trabalhista', 'columns' => [['name' => 'Triagem', 'position' => 1], ['name' => 'Pronto', 'position' => 2, 'mapsToStatus' => 'DONE']]]);
        $cols = $b->json('columns');
        $upd = $c->put('/kanban/boards/'.$b->json('id'), ['name' => 'Trabalhista 2', 'columns' => [['id' => $cols[0]['id'], 'name' => 'Entrada', 'position' => 1], ['name' => 'Em análise', 'position' => 2], ['id' => $cols[1]['id'], 'name' => 'Pronto', 'position' => 3, 'mapsToStatus' => 'DONE']]]);
        $upd->assertOk();
        $this->assertSame(['Entrada', 'Em análise', 'Pronto'], array_column($upd->json('columns'), 'name'));
        $c->post('/kanban/boards', ['name' => 'Repetida', 'columns' => [['name' => 'A', 'position' => 1], ['name' => 'B', 'position' => 1]]])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'columns.1.position');
        $c->del('/kanban/boards/'.$b->json('id'))->assertStatus(204);
    }

    public function test_cartoes_paginados_mover_para_concluido_conclui_e_voltar_reabre(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $board = $this->defaultBoard($tenant->id);
        $def = $c->get("/kanban/boards/{$board->id}")->json();
        [$todo, $doing, $done] = $def['columns'];
        $list = $this->defaultList($c);
        $ids = [];
        foreach (['Cartão 1', 'Cartão 2', 'Cartão 3'] as $t) {
            $r = $c->post('/activities', $this->catalogTitle($c, 'TASK', $t) + ['taskListId' => $list, 'responsibleId' => $user->id, 'kanbanBoardId' => $def['id'], 'kanbanColumnId' => $todo['id']]);
            $r->assertStatus(201);
            $ids[] = $r->json('id');
        }
        $path = "/kanban/boards/{$def['id']}/columns/{$todo['id']}/cards";
        $p1 = $c->get("$path?limit=2");
        $this->assertCount(2, $p1->json('items'));
        $this->assertSame(3, $p1->json('total'));
        $this->assertNotEmpty($p1->json('nextCursor'));
        $this->assertArrayHasKey('permissions', $p1->json('items.0'));
        $this->assertSame(['id' => $def['id'], 'name' => 'Kanban Padrão'], $p1->json('items.0.kanbanColumn.board'));
        $this->assertArrayNotHasKey('boardId', $p1->json('items.0.kanbanColumn'));
        $p2 = $c->get("$path?limit=2&cursor=".$p1->json('nextCursor'));
        $this->assertCount(1, $p2->json('items'));

        $mv = $c->post("/kanban/cards/{$ids[0]}/move", ['columnId' => $done['id'], 'position' => 0]);
        $mv->assertStatus(200);
        $this->assertSame('DONE', $mv->json('status'));
        $this->assertSame($done['id'], $mv->json('kanbanColumnId'));
        $back = $c->post("/kanban/cards/{$ids[0]}/move", ['columnId' => $doing['id'], 'position' => 0]);
        $this->assertSame('OPEN', $back->json('status'));
        // concluir pela atividade move o cartão para a coluna concluída
        $this->assertSame($done['id'], $c->post("/activities/{$ids[1]}/complete")->json('kanbanColumnId'));
        // filtro de busca na coluna
        $this->assertSame([$ids[2]], array_column($c->get("$path?q=Cartão%203")->json('items'), 'id'));
        // reordenação dentro da coluna
        $c->post("/kanban/cards/{$ids[2]}/move", ['columnId' => $done['id'], 'position' => 0]);
        $this->assertSame($ids[2], $c->get("/kanban/boards/{$def['id']}/columns/{$done['id']}/cards")->json('items.0.id'));
    }

    public function test_quadro_de_outro_escritorio_responde_404(): void
    {
        ['client' => $a, 'tenant' => $tenantA] = $this->createTenantWithOwner();
        ['client' => $b, 'user' => $userB] = $this->createTenantWithOwner();
        $board = $this->defaultBoard($tenantA->id);
        $def = $a->get('/kanban/boards')->json('0');
        $b->get("/kanban/boards/{$board->id}")->assertStatus(404);
        $b->get("/kanban/boards/{$board->id}/summary")->assertStatus(404);
        $b->get("/kanban/boards/{$board->id}/columns/{$def['columns'][0]['id']}/cards")->assertStatus(404);
        $t = $b->post('/activities', $this->catalogTitle($b, 'TASK', 'x') + ['taskListId' => $this->defaultList($b), 'responsibleId' => $userB->id]);
        $b->post('/kanban/cards/'.$t->json('id').'/move', ['columnId' => $def['columns'][2]['id'], 'position' => 0])->assertStatus(422);
    }

    public function test_resumo_considera_filtros_atrasos_e_permissoes_de_visualizacao(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $board = $this->defaultBoard($tenant->id);
        $def = $c->get('/kanban/boards')->json('0');
        $taskListId = $this->defaultList($c);
        $today = $this->spToday();
        $yesterday = $this->addDays($today, -1);
        $create = function (string $title, ?string $dueDate = null) use ($c, $user, $taskListId, $def) {
            $body = $this->catalogTitle($c, 'TASK', $title) + ['responsibleId' => $user->id, 'taskListId' => $taskListId, 'kanbanBoardId' => $def['id'], 'kanbanColumnId' => $def['columns'][0]['id']];
            if ($dueDate) {
                $body['dueDate'] = $dueDate;
            }
            $r = $c->post('/activities', $body);
            $r->assertStatus(201);

            return $r->json('id');
        };
        $create('Pendente atrasada', $yesterday);
        $create('Pendente hoje', $today);
        $create('Pendente sem data');
        $done = $create('Concluída antiga', $yesterday);
        $c->post("/activities/$done/complete");
        $summary = fn (string $query = '') => $c->get("/kanban/boards/{$board->id}/summary$query")->json();
        $this->assertSame(['total' => 4, 'open' => 3, 'done' => 1, 'overdue' => 1], $summary('?limit=1'));
        $this->assertSame(['total' => 2, 'open' => 2, 'done' => 0, 'overdue' => 0], $summary("?from=$today&to=$today"));
        $this->assertSame(['total' => 3, 'open' => 3, 'done' => 0, 'overdue' => 1], $summary('?q=Pendente'));
        $this->assertSame(0, $summary('?types=EVENT')['total']);
        ['client' => $other, 'user' => $otherUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'CASE', 'title' => 'Caso privado', 'visibility' => 'PRIVATE', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $hidden = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Atividade privada') + ['matterId' => $matter->id, 'responsibleId' => $user->id, 'taskListId' => $taskListId, 'kanbanBoardId' => $def['id'], 'kanbanColumnId' => $def['columns'][0]['id']]);
        $hidden->assertStatus(201);
        $this->assertSame(5, $summary()['total']);
        $this->assertSame(['total' => 4, 'open' => 3, 'done' => 1, 'overdue' => 1], $other->get("/kanban/boards/{$board->id}/summary")->json());
        $this->assertSame(0, $summary('?responsibleIds='.$otherUser->id)['total']);
    }
}
