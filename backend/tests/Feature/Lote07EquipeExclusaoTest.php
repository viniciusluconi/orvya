<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\AuditLog;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\SavedView;
use App\Models\TaskList;
use Tests\TestCase;

/** Exclusão de equipe: o que já terminou passa a quem criou ou, se essa pessoa saiu, a quem está excluindo. */
class Lote07EquipeExclusaoTest extends TestCase
{
    use ActivitiesHelpers;

    private function vinculo(string $tenantId, string $userId): string
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->value('id');
    }

    public function test_equipe_com_historico_de_quem_ja_saiu_pode_ser_excluida(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $saiu = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $inativo = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $equipe = $this->makeTeam($t->id, 'Trabalhista', [$titular->id])->id;
        $tarefa = fn (string $criador) => Activity::admin()->create(['tenantId' => $t->id, 'type' => 'TASK', 'title' => 'Feita', 'status' => 'DONE', 'responsibleTeamId' => $equipe, 'createdById' => $criador])->id;
        $processo = fn (string $criador) => $this->newMatter($t->id, $criador, ['responsibleId' => null, 'responsibleTeamId' => $equipe, 'status' => 'CLOSED'])->id;
        $tarefas = [$tarefa($saiu->id), $tarefa($inativo->id)];
        $processos = [$processo($saiu->id), $processo($inativo->id)];
        $c->del('/office/members/'.$this->vinculo($t->id, $saiu->id))->assertOk();
        $c->patch('/office/members/'.$this->vinculo($t->id, $inativo->id), ['status' => 'INACTIVE'])->assertOk();

        // Quem exclui a equipe não é o titular: fica com o que era de quem saiu.
        $admin = $this->addMember($t->id, 'COORDINATOR', ['isAdmin' => true]);
        $admin['client']->del("/office/teams/$equipe")->assertStatus(204);
        $esperado = [$admin['user']->id, $inativo->id];
        $this->assertSame($esperado, array_map(static fn ($id) => Activity::admin()->find($id)->responsibleId, $tarefas));
        $this->assertSame($esperado, array_map(static fn ($id) => Matter::admin()->find($id)->responsibleId, $processos));
        $this->assertSame($esperado, array_map(static fn ($id) => AuditLog::admin()->where('action', 'matter.update')->where('entityId', $id)->firstOrFail()->after['responsibleId'], $processos));
    }

    public function test_ficha_da_equipe_conta_o_que_muda_para_os_membros_com_a_exclusao(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $equipe = $this->makeTeam($t->id, 'Cível', [$titular->id])->id;
        $outra = $this->makeTeam($t->id, 'Outra', [$titular->id])->id;
        $this->newMatter($t->id, $titular->id, ['visibility' => 'TEAM', 'teamId' => $equipe]);
        $this->newMatter($t->id, $titular->id, ['visibility' => 'TEAM', 'teamId' => $equipe, 'status' => 'CLOSED']);
        $this->newMatter($t->id, $titular->id, ['visibility' => 'PUBLIC', 'teamId' => $equipe]);
        $this->newMatter($t->id, $titular->id, ['visibility' => 'TEAM', 'teamId' => $outra]);
        TaskList::admin()->create(['tenantId' => $t->id, 'ownerId' => $titular->id, 'name' => 'Triagem', 'teamId' => $equipe]);
        SavedView::admin()->create(['tenantId' => $t->id, 'ownerId' => $titular->id, 'module' => 'TASKS', 'name' => 'Da equipe', 'visibility' => 'TEAM', 'teamId' => $equipe, 'config' => ['params' => ['a' => 'b']]]);
        $c->get("/office/teams/$equipe")->assertOk()->assertJsonPath('name', 'Cível')->assertJsonPath('usage', ['restrictedMatters' => 1, 'queues' => 1, 'sharedViews' => 1]);
        $c->get("/office/teams/$outra")->assertOk()->assertJsonPath('usage', ['restrictedMatters' => 1, 'queues' => 0, 'sharedViews' => 0]);
    }
}
