<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\AuditLog;
use Tests\TestCase;

/** O que o formulário de atividade pede ao servidor: títulos, documentos no histórico, recorrência e lista. */
class Lote03FormularioTest extends TestCase
{
    use ActivitiesHelpers;

    public function test_historico_nao_diz_o_nome_do_documento_de_processo_que_a_pessoa_nao_ve(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $ana, 'user' => $anaUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($tenant->id, $owner->id, ['visibility' => 'PRIVATE']);
        $document = static fn (string $name, array $links = []) => $c->post('/documents/link', ['description' => $name, 'url' => 'https://exemplo.com.br/doc'] + $links)->assertCreated()->json('id');
        $secret = $document('Acordo sigiloso Fulano', ['matterId' => $matter->id]);
        $open = $document('Procuração padrão');
        $history = static fn ($client, string $id) => implode("\n", array_column($client->get("/activities/$id/history")->assertOk()->json(), 'text'));
        $task = $this->catalogTitle($c, 'TASK', 'Conferir') + ['taskListId' => $this->defaultList($c)];

        $id = $c->post('/activities', $task + ['responsibleId' => $anaUser->id])->assertCreated()->json('id');
        $c->post("/activities/$id/documents", ['documentIds' => [$secret]])->assertSuccessful();
        $c->post("/activities/$id/documents", ['documentIds' => [$open]])->assertSuccessful();
        $c->del("/activities/$id/documents/$secret")->assertSuccessful();
        $text = $history($ana, $id);
        $this->assertStringNotContainsString('Acordo sigiloso', $text);
        $this->assertStringContainsString('anexou um documento do Orvya.', $text);
        $this->assertStringContainsString('removeu um documento do Orvya da atividade.', $text);
        $this->assertStringContainsString('anexou o documento Procuração padrão.', $text);

        // A atividade pode sair do processo depois: o histórico já gravado passa a outras pessoas.
        $id = $c->post('/activities', $task + ['responsibleId' => $owner->id, 'matterId' => $matter->id])->assertCreated()->json('id');
        $c->post("/activities/$id/documents", ['documentIds' => [$secret]])->assertSuccessful();
        $c->put("/activities/$id", ['matterId' => null, 'responsibleId' => $anaUser->id])->assertOk();
        $this->assertSame([], $ana->get("/activities/$id")->assertOk()->json('documents'));
        $this->assertStringContainsString('anexou um documento do Orvya.', $history($ana, $id));
        $this->assertStringNotContainsString('Acordo sigiloso', $history($ana, $id));
        $audit = AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'activity.documents.link')->where('entityId', $id)->sole();
        $this->assertSame('Acordo sigiloso Fulano', $audit->after[0]['description']);
    }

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

    public function test_recorrencia_nao_termina_antes_do_proprio_evento(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $event = $this->catalogTitle($c, 'EVENT', 'Reunião') + ['responsibleId' => $user->id, 'recurrenceRule' => 'WEEKLY'];
        $at = static fn (string $day) => ['startAt' => "{$day}T13:00:00.000Z", 'endAt' => "{$day}T13:30:00.000Z"];
        $refused = static fn ($response) => $response->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'recurrenceUntil');
        $day = $this->addDays($this->spToday(), 20);
        $refused($c->post('/activities', $event + $at($day) + ['recurrenceUntil' => $this->addDays($day, -10)]));
        $id = $c->post('/activities', $event + $at($day) + ['recurrenceUntil' => $this->addDays($day, 7)])->assertCreated()->json('id');
        $refused($c->put("/activities/$id?scope=following", ['recurrenceUntil' => $this->addDays($day, -1)]));

        // Só a última ocorrência passa do fim da série: a data dela muda sem mexer na recorrência.
        $last = Activity::admin()->where('recurrenceParentId', $id)->firstOrFail();
        $c->put("/activities/{$last->id}?scope=this", $at($this->addDays($day, 9)))->assertOk();
        $c->put("/activities/{$last->id}?scope=following", ['location' => 'Sala 2'])->assertOk();
    }

    public function test_serie_nao_passa_inteira_para_depois_do_proprio_fim(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $at = static fn (string $day) => ['startAt' => "{$day}T13:00:00.000Z", 'endAt' => "{$day}T13:30:00.000Z"];
        $day = $this->addDays($this->spToday(), 20);
        $id = $c->post('/activities', $this->catalogTitle($c, 'EVENT', 'Reunião') + $at($day) + ['responsibleId' => $user->id, 'recurrenceRule' => 'WEEKLY', 'recurrenceUntil' => $this->addDays($day, 14)])->assertCreated()->json('id');
        $c->put("/activities/$id?scope=following", $at($this->addDays($day, 40)))->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.path', 'recurrenceUntil')
            ->assertJsonPath('error.details.fieldErrors.0.message', 'A repetição não pode terminar antes da data da atividade.');
        $c->put("/activities/$id?scope=following", $at($this->addDays($day, 1)))->assertOk()->assertJsonPath('following.changed', 2);
    }

    public function test_detalhe_diz_de_quem_e_a_lista_da_tarefa(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $ana, 'user' => $anaUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $list = $this->defaultList($c);
        $id = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Conferir') + ['taskListId' => $list, 'responsibleId' => $anaUser->id])->assertCreated()->json('id');
        $this->assertSame(['id' => $list, 'ownerId' => $owner->id, 'queueName' => null], $ana->get("/activities/$id")->assertOk()->json('taskList'));
    }
}
