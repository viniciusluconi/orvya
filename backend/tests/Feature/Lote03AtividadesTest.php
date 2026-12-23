<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Membership;
use App\Models\TaskList;
use App\Models\Workflow;
use App\Models\WorkflowStep;
use Tests\TestCase;

/** Atividades no servidor: fluxo de trabalho, responsáveis, fila, versão, conclusão, planilha e PDF. */
class Lote03AtividadesTest extends TestCase
{
    use ActivitiesHelpers;

    /** @param list<array<string, mixed>> $steps */
    private function workflow(string $tenantId, array $steps): string
    {
        $workflow = Workflow::admin()->create(['tenantId' => $tenantId, 'title' => 'Contestação']);
        foreach ($steps as $i => $step) {
            WorkflowStep::admin()->create($step + ['tenantId' => $tenantId, 'workflowId' => $workflow->id, 'position' => $i, 'title' => 'Etapa '.($i + 1), 'type' => 'TASK',
                'offsetSign' => 1, 'offsetDays' => $i + 1, 'businessDays' => false, 'baseDate' => 'CREATION_DATE', 'responsibleMode' => 'ACTIVITY_RESPONSIBLE', 'priority' => 0]);
        }

        return $workflow->id;
    }

    // ---------------- Fluxo de trabalho ----------------

    public function test_workflow_nao_deixa_o_prazo_com_quem_saiu_do_escritorio(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $bia] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $workflow = $this->workflow($tenant->id, [
            ['type' => 'DEADLINE', 'title' => 'Contestar', 'responsibleMode' => 'SPECIFIC_USER', 'responsibleUserId' => $ana->id],
            ['type' => 'DEADLINE', 'title' => 'Revisar'],
        ]);
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => $this->spToday(), 'responsibleId' => $bia->id])->json('id');
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $ana->id)->update(['status' => 'INACTIVE']);

        $r = $c->post("/activities/$d/apply-workflow", ['workflowId' => $workflow])->assertOk();
        $this->assertSame(1, $r->json('reassigned'));
        $this->assertSame([$bia->id, $bia->id], array_map(static fn (string $id) => Activity::admin()->find($id)->responsibleId, $r->json('ids')));
        $this->assertSame(1, Alert::admin()->where('userId', $bia->id)->where('body', 'Prazo: Contestar')->count());
        $this->assertStringContainsString('O responsável previsto não está ativo ou não vê a atividade', Comment::admin()->where('activityId', $r->json('ids.0'))->value('text'));

        // O responsável da atividade de origem também saiu: fica com quem aplicou.
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $bia->id)->update(['status' => 'INACTIVE']);
        $d2 = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => $this->spToday(), 'responsibleId' => $owner->id])->json('id');
        Activity::admin()->where('id', $d2)->update(['responsibleId' => $bia->id]);
        $r = $c->post("/activities/$d2/apply-workflow", ['workflowId' => $workflow])->assertOk();
        $this->assertSame([$owner->id, $owner->id], array_map(static fn (string $id) => Activity::admin()->find($id)->responsibleId, $r->json('ids')));
    }

    public function test_workflow_em_processo_restrito_passa_por_cima_de_quem_nao_o_ve(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($tenant->id, $owner->id, ['visibility' => 'PRIVATE']);
        $workflow = $this->workflow($tenant->id, [['type' => 'DEADLINE', 'responsibleMode' => 'SPECIFIC_USER', 'responsibleUserId' => $ana->id]]);
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => $this->spToday(), 'responsibleId' => $owner->id, 'matterId' => $matter->id])->json('id');
        $r = $c->post("/activities/$d/apply-workflow", ['workflowId' => $workflow])->assertOk();
        $this->assertSame($owner->id, Activity::admin()->find($r->json('ids.0'))->responsibleId);
    }

    public function test_workflow_nao_se_repete_e_nao_fica_pela_metade(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $workflow = $this->workflow($tenant->id, [[], ['type' => 'DEADLINE'], []]);
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => $this->spToday(), 'responsibleId' => $owner->id])->json('id');
        $made = static fn () => Activity::admin()->where('tenantId', $tenant->id)->where('id', '!=', $d)->count();

        // Uma falha na segunda etapa desfaz a primeira.
        $seen = 0;
        $fail = true;
        Activity::creating(static function () use (&$seen, &$fail) {
            if ($fail && ++$seen === 2) {
                throw new \RuntimeException('queda');
            }
        });
        $c->post("/activities/$d/apply-workflow", ['workflowId' => $workflow])->assertStatus(500);
        $fail = false;
        $this->assertSame(0, $made());

        $r = $c->post("/activities/$d/apply-workflow", ['workflowId' => $workflow])->assertOk();
        $this->assertSame(3, $made());
        $texts = array_map(static fn (string $id) => Comment::admin()->where('activityId', $id)->value('text'), $r->json('ids'));
        $this->assertStringContainsString('criou o prazo pelo workflow', $texts[1]);
        $this->assertStringContainsString('(3 atividades)', Comment::admin()->where('activityId', $d)->orderByDesc('createdAt')->value('text'));

        $c->post("/activities/$d/apply-workflow", ['workflowId' => $workflow])->assertStatus(409)->assertJsonPath('error.code', 'WORKFLOW_ALREADY_APPLIED');
        $this->assertSame(3, $made());
        // Encerradas ou excluídas as da primeira vez, aplicar de novo é uma escolha, não uma repetição.
        Activity::admin()->whereIn('id', $r->json('ids'))->update(['status' => 'DONE']);
        $c->post("/activities/$d/apply-workflow", ['workflowId' => $workflow])->assertOk();
        $this->assertSame(6, $made());
    }

    public function test_tarefa_do_workflow_sempre_tem_lista(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $workflow = $this->workflow($tenant->id, [[]]);
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => $this->spToday(), 'responsibleId' => $owner->id])->json('id');
        TaskList::admin()->where('tenantId', $tenant->id)->delete();
        $id = $c->post("/activities/$d/apply-workflow", ['workflowId' => $workflow])->assertOk()->json('ids.0');
        $this->assertSame($this->defaultList($c), Activity::admin()->find($id)->taskListId);
        $c->post("/activities/$id/reschedule", ['preset' => 'TOMORROW'])->assertOk();
    }

    // ---------------- Responsável e envolvidos ----------------

    public function test_quem_nao_ve_o_processo_restrito_nao_vira_responsavel_nem_envolvido(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($tenant->id, $owner->id, ['visibility' => 'PRIVATE']);
        $open = $this->newMatter($tenant->id, $owner->id);
        $team = $this->makeTeam($tenant->id, 'Triagem', [$ana->id]);
        $base = $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => $this->addDays($this->spToday(), 3)];
        $refused = function ($response, string $path) use ($ana) {
            $response->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', $path);
            $this->assertStringContainsString($path === 'responsibleTeamId' ? 'equipe' : $ana->name, $response->json('error.details.fieldErrors.0.message'));
        };

        $refused($c->post('/activities', $base + ['responsibleId' => $ana->id, 'matterId' => $matter->id]), 'responsibleId');
        $refused($c->post('/activities', $base + ['responsibleId' => $owner->id, 'participantIds' => [$ana->id], 'matterId' => $matter->id]), 'participantIds');
        $this->assertStringContainsString('equipe', $c->post('/activities', $base + ['responsibleTeamId' => $team->id, 'matterId' => $matter->id])->assertStatus(422)->json('error.details.fieldErrors.0.message'));

        // Na edição: trocar o responsável, envolver alguém ou levar a atividade para o processo restrito.
        $id = $c->post('/activities', $base + ['responsibleId' => $owner->id, 'matterId' => $matter->id])->assertStatus(201)->json('id');
        $refused($c->patch("/activities/$id/quick", ['responsibleId' => $ana->id]), 'responsibleId');
        $refused($c->put("/activities/$id", ['participantIds' => [$ana->id]]), 'participantIds');
        $other = $c->post('/activities', $base + ['responsibleId' => $ana->id, 'matterId' => $open->id])->assertStatus(201)->json('id');
        $refused($c->put("/activities/$other", ['matterId' => $matter->id]), 'responsibleId');
        $c->put("/activities/$other", ['matterId' => $matter->id, 'responsibleId' => $owner->id])->assertOk();

        // O que já estava assim não trava a edição de outro campo.
        Activity::admin()->where('id', $id)->update(['responsibleId' => $ana->id]);
        $c->put("/activities/$id", ['description' => 'Conferir a guia.'])->assertOk();
    }
}
