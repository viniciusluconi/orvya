<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

/** Filas da equipe: tarefa sem responsável até "Pegar", distribuição manual e em rodízio, quem vê e isolamento. */
class TeamQueuesTest extends TestCase
{
    use ActivitiesHelpers;

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>, 2: array<string, mixed>, 3: Team, 4: string} */
    private function queue(): array
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $ana = $this->addMember($tid, 'AUTONOMOUS_LAWYER');
        $bia = $this->addMember($tid, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tid, 'name' => 'Triagem']);
        foreach ([$ana, $bia] as $m) {
            TeamMember::admin()->create(['tenantId' => $tid, 'teamId' => $team->id, 'userId' => $m['user']->id]);
        }
        // Nomes em ordem: o rodízio segue a ordem dos nomes.
        Database::connection('admin')->table('User')->where('id', $ana['user']->id)->update(['name' => 'Ana Lima']);
        Database::connection('admin')->table('User')->where('id', $bia['user']->id)->update(['name' => 'Bia Souza']);
        $ana['client']->post('/task-lists/queues', ['name' => 'Fila', 'teamId' => $team->id])->assertStatus(403);
        $id = $t['client']->post('/task-lists/queues', ['name' => 'Fila da triagem', 'teamId' => $team->id])->assertStatus(201)->json('id');

        return [$t, $ana, $bia, $team, $id];
    }

    private function task(array $who, string $listId, string $title): string
    {
        return $who['client']->post('/activities', $this->catalogTitle($who['client'], 'TASK', $title) + ['taskListId' => $listId, 'responsibleId' => $who['user']->id, 'dueDate' => '2027-01-10'])
            ->assertStatus(201)->json('id');
    }

    public function test_tarefa_entra_sem_responsavel_e_o_membro_pega(): void
    {
        [$t, $ana, $bia, $team, $queue] = $this->queue();
        $lists = $ana['client']->get('/task-lists')->assertOk()->json();
        $row = collect($lists)->firstWhere('id', $queue);
        $this->assertTrue($row['isQueue']);
        $this->assertSame('Triagem', $row['teamName']);
        $this->assertFalse($row['canManage']);

        $id = $this->task($t, $queue, 'Responder cliente');
        $a = Activity::admin()->findOrFail($id);
        $this->assertNull($a->responsibleId);
        $this->assertSame($team->id, $a->responsibleTeamId);
        $this->assertSame(1, collect($ana['client']->get('/task-lists')->json())->firstWhere('id', $queue)['unassignedCount']);
        $this->assertSame(1, Alert::admin()->where('userId', $bia['user']->id)->where('title', 'Tarefa atribuída à sua equipe')->count());
        // A fila aparece em Tarefas para os membros.
        $this->assertSame([$id], array_column($bia['client']->get("/activities?taskListId=$queue&types=TASK")->json('items'), 'id'));

        $ana['client']->post("/activities/$id/claim")->assertOk()->assertJsonPath('responsibleId', $ana['user']->id);
        $bia['client']->post("/activities/$id/claim")->assertStatus(409)->assertJsonPath('error.code', 'QUEUE_TAKEN');
        $outsider = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $other = $this->task($t, $queue, 'Outra tarefa');
        $outsider['client']->post("/activities/$other/claim")->assertStatus(403);
        // Tarefa fora de fila não tem "Pegar".
        $plain = $this->task($t, $this->defaultList($t['client']), 'Comum');
        $ana['client']->post("/activities/$plain/claim")->assertStatus(404);
    }

    public function test_gestor_distribui_manual_e_em_rodizio(): void
    {
        [$t, $ana, $bia, $team, $queue] = $this->queue();
        $ids = array_map(fn ($n) => $this->task($t, $queue, "Tarefa $n"), [1, 2, 3]);
        $ana['client']->post("/activities/{$ids[0]}/assign", ['userId' => $bia['user']->id])->assertStatus(403);
        $t['client']->post("/activities/{$ids[0]}/assign", ['userId' => $t['user']->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'userId');
        $t['client']->post("/activities/{$ids[0]}/assign", ['userId' => $bia['user']->id])->assertOk()->assertJsonPath('responsibleId', $bia['user']->id);
        $this->assertSame(1, Alert::admin()->where('userId', $bia['user']->id)->where('title', 'Tarefa da fila atribuída a você')->count());

        $ana['client']->post("/task-lists/$queue/distribute")->assertStatus(403);
        // Rodízio: Ana, Bia (pela ordem dos nomes), e a próxima rodada continua de onde parou.
        $r = $t['client']->post("/task-lists/$queue/distribute")->assertOk();
        $this->assertSame(2, $r->json('assigned'));
        $this->assertSame([$ana['user']->id, $bia['user']->id], [Activity::admin()->find($ids[1])->responsibleId, Activity::admin()->find($ids[2])->responsibleId]);
        $this->assertSame($bia['user']->id, TaskList::admin()->find($queue)->lastAssignedUserId);
        $next = $this->task($t, $queue, 'Tarefa 4');
        // Membro inativo fica de fora do rodízio.
        Membership::admin()->where('tenantId', $t['tenant']->id)->where('userId', $bia['user']->id)->update(['status' => 'INACTIVE']);
        $t['client']->post("/task-lists/$queue/distribute")->assertOk()->assertJsonPath('assigned', 1);
        $this->assertSame($ana['user']->id, Activity::admin()->find($next)->responsibleId);
        $this->assertSame(0, $t['client']->post("/task-lists/$queue/distribute")->json('assigned'));
    }

    public function test_fila_nao_mostra_tarefa_de_processo_que_o_membro_nao_ve_e_isolamento(): void
    {
        [$t, $ana, , , $queue] = $this->queue();
        $private = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Sigiloso', 'status' => 'ACTIVE', 'visibility' => 'PRIVATE', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $secret = $t['client']->post('/activities', $this->catalogTitle($t['client'], 'TASK', 'Do sigiloso') + ['taskListId' => $queue, 'matterId' => $private->id, 'responsibleId' => $t['user']->id, 'dueDate' => '2027-01-10'])
            ->assertStatus(201)->json('id');
        $this->assertSame([], $ana['client']->get("/activities?taskListId=$queue&types=TASK")->json('items'));
        $ana['client']->post("/activities/$secret/claim")->assertStatus(404);

        $other = $this->createTenantWithOwner();
        $other['client']->post("/task-lists/$queue/distribute")->assertStatus(404);
        $seen = Ctx::runAsTenant($other['tenant']->id, static fn () => Db::tx(static fn () => Database::connection('pgsql')->table('TaskList')->where('id', $queue)->count()));
        $this->assertSame(0, $seen);
    }

    public function test_rodizio_e_atribuicao_respeitam_quem_ve_e_a_versao_sobe(): void
    {
        [$t, $ana, $bia, , $queue] = $this->queue();
        // Processo privado de que só a Bia é responsável: só ela vê a tarefa ligada a ele.
        $private = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Sigiloso', 'status' => 'ACTIVE', 'visibility' => 'PRIVATE', 'responsibleId' => $bia['user']->id, 'createdById' => $t['user']->id]);
        $secret = $t['client']->post('/activities', $this->catalogTitle($t['client'], 'TASK', 'Do sigiloso') + ['taskListId' => $queue, 'matterId' => $private->id, 'responsibleId' => $t['user']->id, 'dueDate' => '2027-01-10'])
            ->assertStatus(201)->json('id');
        $this->assertSame(0, collect($ana['client']->get('/task-lists')->json())->firstWhere('id', $queue)['unassignedCount']);
        $this->assertSame(1, collect($bia['client']->get('/task-lists')->json())->firstWhere('id', $queue)['unassignedCount']);
        $t['client']->post("/activities/$secret/assign", ['userId' => $ana['user']->id])->assertStatus(422);

        // A vez seria da Ana (primeira pelo nome), mas ela não vê: vai para a Bia.
        $t['client']->post("/task-lists/$queue/distribute")->assertOk()->assertJsonPath('assigned', 1);
        $this->assertSame($bia['user']->id, Activity::admin()->find($secret)->responsibleId);
        $this->assertSame(0, Alert::admin()->where('userId', $ana['user']->id)->where('title', 'Tarefa da fila atribuída a você')->count());

        // Pegar sobe a versão: a edição aberta antes recebe conflito em vez de desfazer.
        $open = $this->task($t, $queue, 'Comum');
        $before = Activity::admin()->find($open)->version;
        $ana['client']->post("/activities/$open/claim")->assertOk();
        $this->assertSame($before + 1, Activity::admin()->find($open)->version);
    }

    public function test_so_tarefa_entra_e_a_que_ninguem_ve_nao_trava_o_rodizio(): void
    {
        [$t, $ana, $bia, , $queue] = $this->queue();
        $tid = $t['tenant']->id;
        $template = Activity::admin()->findOrFail($this->task($t, $queue, 'Modelo'));
        $copy = static fn (array $extra) => $extra + array_intersect_key($template->getAttributes(), array_flip(['tenantId', 'type', 'title', 'status', 'taskListId', 'responsibleTeamId', 'createdById', 'priority', 'createdAt', 'updatedAt']));
        // Prazo com a fila marcada (a API de atividades aceita `taskListId` em qualquer tipo): a fila não mexe nele.
        $deadline = 'prazo-'.$queue;
        Activity::admin()->insert($copy(['id' => $deadline, 'type' => 'DEADLINE', 'dueDate' => '2025-01-01']));
        $ana['client']->post("/activities/$deadline/claim")->assertStatus(404);
        $t['client']->post("/activities/$deadline/assign", ['userId' => $ana['user']->id])->assertStatus(404);

        // Tarefas antigas de um processo que nenhum membro vê, à frente de uma que todos veem.
        $hidden = Matter::admin()->create(['tenantId' => $tid, 'type' => 'CASE', 'title' => 'Só do dono', 'status' => 'ACTIVE', 'visibility' => 'PRIVATE', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        Activity::admin()->where('id', $template->id)->update(['matterId' => $hidden->id, 'dueDate' => '2026-01-01']);
        $rows = [];
        for ($i = 0; $i < 501; $i++) {
            $rows[] = $copy(['id' => "oculta-$i-$queue", 'matterId' => $hidden->id, 'dueDate' => '2026-01-01']);
        }
        foreach (array_chunk($rows, 200) as $chunk) {
            Activity::admin()->insert($chunk);
        }
        $visible = $this->task($t, $queue, 'Para qualquer um');

        $t['client']->post("/task-lists/$queue/distribute")->assertOk()->assertJsonPath('assigned', 1);
        $this->assertSame($ana['user']->id, Activity::admin()->find($visible)->responsibleId);
        $this->assertNull(Activity::admin()->find($deadline)->responsibleId);
        $this->assertSame(502, Activity::admin()->where('taskListId', $queue)->where('type', 'TASK')->whereNull('responsibleId')->count());
    }
}
