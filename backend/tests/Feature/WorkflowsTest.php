<?php

namespace Tests\Feature;

use Tests\TestCase;

class WorkflowsTest extends TestCase
{
    use ActivitiesHelpers;

    public function test_valida_limites(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $r = $c->post('/workflows', ['title' => str_repeat('x', 117), 'description' => str_repeat('y', 257), 'steps' => [['title' => str_repeat('z', 501), 'days' => 1]]]);
        $r->assertStatus(422);
        $paths = array_column($r->json('error.details.fieldErrors'), 'path');
        foreach (['title', 'description', 'steps.0.title'] as $expected) {
            $this->assertContains($expected, $paths);
        }
    }

    public function test_preview_pula_fins_de_semana_e_feriados_moveis_e_feriado_do_escritorio_conta(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $w = $c->post('/workflows', ['title' => 'Feriados móveis', 'steps' => [
            ['title' => '+1 útil', 'sign' => 1, 'days' => 1, 'businessDays' => true, 'baseDate' => 'ACTIVITY_DATE'],
            ['title' => '-2 corridos', 'sign' => -1, 'days' => 2, 'businessDays' => false, 'baseDate' => 'ACTIVITY_DATE'],
            ['title' => '+0 criação', 'sign' => 1, 'days' => 0, 'businessDays' => true, 'baseDate' => 'CREATION_DATE'],
        ]]);
        $w->assertStatus(201);
        $this->assertCount(3, $w->json('steps'));
        $id = $w->json('id');
        $prev = fn (string $baseDate) => array_column($c->post("/workflows/$id/preview", ['baseDate' => $baseDate])->json('steps'), 'date');
        // Carnaval 2027: 08 e 09/02 (sexta 05/02 + 1 útil → quarta 10/02)
        $this->assertSame(['2027-02-10', '2027-02-03', $this->spToday()], $prev('2027-02-05'));
        // Sexta-feira Santa 2027: 26/03 (quinta 25/03 + 1 útil → segunda 29/03)
        $this->assertSame('2027-03-29', $prev('2027-03-25')[0]);
        // Corpus Christi 2027: 27/05 (quarta 26/05 + 1 útil → sexta 28/05)
        $this->assertSame('2027-05-28', $prev('2027-05-26')[0]);
        // Feriado forense do escritório em 28/05/2027 → segunda 31/05
        $h = $c->post('/holidays', ['date' => '2027-05-28', 'name' => 'Feriado forense', 'scope' => 'FORENSE']);
        $h->assertStatus(201);
        $this->assertSame('2027-05-28', $h->json('date'));
        $this->assertSame('2027-05-31', $prev('2027-05-26')[0]);
        $list = $c->get('/holidays?year=2027')->json();
        $this->assertNotEmpty(array_filter($list, static fn ($x) => $x['name'] === 'Corpus Christi'));
        $this->assertNotEmpty(array_filter($list, static fn ($x) => $x['name'] === 'Feriado forense' && ! $x['isNational']));
        $c->del('/holidays/'.$h->json('id'))->assertStatus(204);
        $c->del('/holidays/'.$h->json('id'))->assertStatus(404);
    }

    public function test_previa_sem_salvar_calcula_datas_para_o_editor(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $r = $c->post('/workflows/preview', ['baseDate' => '2027-02-05', 'steps' => [['sign' => 1, 'days' => 1], ['sign' => -1, 'days' => 2, 'businessDays' => false]]]);
        $r->assertOk();
        $this->assertSame(['baseDate' => '2027-02-05', 'dates' => ['2027-02-10', '2027-02-03']], $r->json());
    }

    /** Editor sem etapas (o app do iPhone pede a prévia logo ao abrir um workflow novo): antes, `max(0)` dava 500. */
    public function test_previa_sem_etapas_devolve_lista_vazia(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $c->post('/workflows/preview', ['baseDate' => '2027-02-05', 'steps' => []])->assertOk()->assertExactJson(['baseDate' => '2027-02-05', 'dates' => []]);
    }

    /** Sem atividades vinculadas (desde 29/11/2026), as tarefas do workflow são independentes, com as datas e os responsáveis do modelo. */
    public function test_aplicar_workflow_gera_tarefas_com_datas_e_responsaveis(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $otherUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $w = $c->post('/workflows', ['title' => 'Contestação', 'steps' => [
            ['title' => 'Separar documentos', 'sign' => -1, 'days' => 3, 'businessDays' => true, 'responsibleMode' => 'ACTIVITY_RESPONSIBLE'],
            ['title' => 'Revisar peça', 'sign' => -1, 'days' => 1, 'businessDays' => true, 'responsibleMode' => 'SPECIFIC_USER', 'responsibleUserId' => $user->id, 'priority' => 2],
            ['title' => 'Protocolar', 'sign' => 1, 'days' => 0, 'businessDays' => true, 'responsibleMode' => 'CREATOR'],
        ]]);
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Contestação') + ['dueDate' => '2027-02-10', 'responsibleId' => $otherUser->id])->json('id');
        $r = $c->post("/activities/$d/apply-workflow", ['workflowId' => $w->json('id')]);
        $r->assertStatus(200);
        $this->assertSame(3, $r->json('created'));
        // 10/02/2027 (quarta) −3 úteis: 05/02 (Carnaval 08–09) ; −1 útil: 05/02 ; +0 → 10/02
        $this->assertSame(['2027-02-03', '2027-02-05', '2027-02-10'], $r->json('dates'));
        $ids = $r->json('ids');
        $this->assertCount(3, $ids);
        $created = array_map(static fn (string $id) => $c->get("/activities/$id")->assertOk()->json(), $ids);
        $byTitle = array_column($created, null, 'title');
        $this->assertSame(['2027-02-03', '2027-02-05', '2027-02-10'], array_map(static fn (array $a) => $a['dueDate'], array_values($byTitle)));
        $this->assertSame($otherUser->id, $byTitle['Separar documentos']['responsibleId']);
        $this->assertSame($user->id, $byTitle['Revisar peça']['responsibleId']);
        $this->assertSame(2, $byTitle['Revisar peça']['priority']);
        $this->assertSame($user->id, $byTitle['Protocolar']['responsibleId']);
        $this->assertArrayNotHasKey('parentActivityId', $byTitle['Protocolar']);
        $this->assertArrayNotHasKey('children', $c->get("/activities/$d")->json());
    }

    public function test_crud_e_isolamento_entre_escritorios(): void
    {
        ['client' => $a] = $this->createTenantWithOwner();
        ['client' => $b] = $this->createTenantWithOwner();
        $w = $a->post('/workflows', ['title' => 'Modelo', 'description' => 'Desc', 'steps' => [['title' => 'Passo', 'days' => 2]]]);
        $id = $w->json('id');
        $u = $a->put("/workflows/$id", ['title' => 'Modelo 2', 'steps' => [['title' => 'P1', 'days' => 1], ['title' => 'P2', 'days' => 2]]]);
        $this->assertSame(['P1', 'P2'], array_column($u->json('steps'), 'title'));
        $this->assertSame(2, $a->get('/workflows')->json('0.stepCount'));
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/', $a->get('/workflows')->json('0.createdAt'));
        $b->get("/workflows/$id")->assertStatus(404);
        $b->post("/workflows/$id/preview")->assertStatus(404);
        $a->del("/workflows/$id")->assertStatus(204);
    }

    public function test_restringe_gestao_a_administradores(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $member] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $member->post('/workflows', ['title' => 'Vedado', 'steps' => []])->assertStatus(403);
        $c->post('/workflows', ['title' => 'Permitido', 'steps' => [['title' => 'x', 'days' => 1, 'responsibleMode' => 'SPECIFIC_USER', 'responsibleUserId' => 'inexistente']]])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'steps');
    }
}
