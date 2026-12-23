<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Models\Activity;
use App\Models\ActivitySeries;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\RecordFollower;
use App\Models\TeamMember;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Desativar alguém com atividades em aberto: a lista diz quantas são e quem desativa pode passá-las a outra pessoa. */
class Lote07EquipeDesativarTest extends TestCase
{
    use ActivitiesHelpers;

    private function tarefa(string $tenantId, string $criador, array $dados): Activity
    {
        return Activity::admin()->create($dados + ['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => 'Contestação', 'status' => 'OPEN', 'createdById' => $criador, 'dueDate' => $this->addDays($this->spToday(), 2)]);
    }

    private function vinculo(string $tenantId, string $userId): string
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->value('id');
    }

    /** @return array<string, int> */
    private function emAberto($client): array
    {
        return collect($client->get('/office/members')->assertOk()->json())->pluck('openActivities', 'userId')->all();
    }

    public function test_lista_diz_quantas_atividades_em_aberto_dependem_de_cada_pessoa(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $sozinha = $this->makeTeam($t->id, 'Só a Ana', [$ana->id]);
        $dupla = $this->makeTeam($t->id, 'Dupla', [$ana->id, $titular->id]);
        $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id]);
        $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id, 'status' => 'DONE']);
        $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id, 'deletedAt' => Carbon::now()]);
        $this->tarefa($t->id, $titular->id, ['responsibleTeamId' => $sozinha->id]);
        $this->tarefa($t->id, $titular->id, ['responsibleTeamId' => $dupla->id]);
        $this->assertSame([$ana->id => 2, $titular->id => 0], array_replace([$ana->id => null, $titular->id => null], $this->emAberto($c)));
    }

    public function test_lista_diz_de_quem_mais_dependem_as_atividades_da_equipe(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $caio = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $inativo = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        Membership::admin()->where('id', $this->vinculo($t->id, $inativo->id))->update(['status' => 'INACTIVE']);
        $equipe = $this->makeTeam($t->id, 'Prazos', [$ana->id, $caio->id, $inativo->id]);
        $this->makeTeam($t->id, 'Sem nada em aberto', [$ana->id]);
        $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id]);
        foreach ([1, 2, 3] as $_) {
            $this->tarefa($t->id, $titular->id, ['responsibleTeamId' => $equipe->id]);
        }
        $lista = collect($c->get('/office/members')->assertOk()->json())->keyBy('userId');
        // Uma pessoa de cada vez: a outra continua respondendo pela equipe.
        $this->assertSame([1, 0], [$lista[$ana->id]['openActivities'], $lista[$caio->id]['openActivities']]);
        $this->assertSame([1, 0, []], [$lista[$ana->id]['ownOpenActivities'], $lista[$caio->id]['ownOpenActivities'], $lista[$titular->id]['openTeams']]);
        foreach ([$ana, $caio, $inativo] as $pessoa) {
            [$daEquipe] = $lista[$pessoa->id]['openTeams'];
            $this->assertCount(1, $lista[$pessoa->id]['openTeams']);
            $this->assertSame([$equipe->id, 3], [$daEquipe['id'], $daEquipe['openActivities']]);
            $this->assertEqualsCanonicalizing([$ana->id, $caio->id], $daEquipe['activeUserIds']);
        }
    }

    public function test_desativar_sem_escolher_ninguem_nao_transfere(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $a = $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id]);
        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE'])->assertOk();
        $this->assertSame($ana->id, Activity::admin()->find($a->id)->responsibleId);
        // Mudou de ideia depois: dá para transferir de quem já está desativado.
        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $titular->id])->assertOk()->assertJsonPath('transferredActivities', 1);
        $this->assertSame($titular->id, Activity::admin()->find($a->id)->responsibleId);
    }

    public function test_desativar_passando_as_atividades_a_um_colega(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $bruno = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $equipe = $this->makeTeam($t->id, 'Prazos', [$ana->id]);
        $restrito = $this->newMatter($t->id, $titular->id, ['visibility' => 'PRIVATE']);
        $aberta = $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id, 'alertAmount' => 3, 'alertUnit' => 'DAYS', 'alertSentAt' => Carbon::now()]);
        $feita = $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id, 'status' => 'DONE']);
        $naoVe = $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id, 'matterId' => $restrito->id]);
        $this->tarefa($t->id, $titular->id, ['responsibleTeamId' => $equipe->id]);

        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $bruno->id])->assertOk()
            ->assertJsonPath('status', 'INACTIVE')->assertJsonPath('transferredActivities', 1)->assertJsonPath('keptActivities', 1);
        $aberta = Activity::admin()->find($aberta->id);
        $this->assertSame([$bruno->id, null, 2], [$aberta->responsibleId, $aberta->alertSentAt, $aberta->version]);
        $this->assertSame([$ana->id, $ana->id], [Activity::admin()->find($feita->id)->responsibleId, Activity::admin()->find($naoVe->id)->responsibleId]);
        $this->assertEqualsCanonicalizing([$ana->id, $bruno->id], array_column($c->get("/office/teams/{$equipe->id}")->json('members'), 'userId'));
        $this->assertSame([["Atividades de {$ana->name} passaram para você", '1 atividade em aberto. Você também entrou na equipe Prazos, que ficaria sem ninguém ativo.']],
            Alert::admin()->where('userId', $bruno->id)->get()->map(static fn (Alert $x) => [$x->title, $x->body])->all());
        $this->assertSame(["Responsável alterado de \"{$ana->name}\" para \"{$bruno->name}\" com a desativação do acesso de {$ana->name}."], Comment::admin()->where('activityId', $aberta->id)->pluck('text')->all());
    }

    public function test_passar_as_atividades_nao_abre_processo_restrito_da_equipe(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        ['user' => $bruno, 'client' => $cb] = $this->addMember($t->id, 'COLLABORATOR');
        $acesso = $this->makeTeam($t->id, 'Acesso', [$ana->id]);
        $responsavel = $this->makeTeam($t->id, 'Responsável', [$ana->id]);
        $aberta = $this->makeTeam($t->id, 'Aberta', [$ana->id]);
        $processos = [
            $this->newMatter($t->id, $titular->id, ['visibility' => 'TEAM', 'teamId' => $acesso->id])->id,
            $this->newMatter($t->id, $titular->id, ['visibility' => 'PRIVATE', 'responsibleId' => null, 'responsibleTeamId' => $responsavel->id])->id,
        ];
        $daAna = $this->tarefa($t->id, $titular->id, ['responsibleId' => $ana->id, 'matterId' => $processos[0]]);
        foreach ([$acesso, $responsavel, $aberta] as $equipe) {
            $this->tarefa($t->id, $titular->id, ['responsibleTeamId' => $equipe->id]);
        }
        $r = $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $bruno->id])->assertOk()
            ->assertJsonPath('transferredActivities', 0)->assertJsonPath('keptActivities', 1);
        foreach ($processos as $id) {
            $cb->get("/matters/$id")->assertStatus(404);
        }
        $this->assertSame($ana->id, Activity::admin()->find($daAna->id)->responsibleId);
        $this->assertSame([['id' => $acesso->id, 'name' => 'Acesso'], ['id' => $responsavel->id, 'name' => 'Responsável']], $r->json('keptTeams'));
        $this->assertSame([$aberta->id], TeamMember::admin()->where('tenantId', $t->id)->where('userId', $bruno->id)->pluck('teamId')->all());
        $this->assertSame([['Você entrou na equipe Aberta, que ficaria sem ninguém ativo.']], Alert::admin()->where('userId', $bruno->id)->get()->map(static fn (Alert $x) => [$x->body])->all());

        // Quem já vê os processos assume as equipes.
        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $titular->id])->assertOk()
            ->assertJsonPath('transferredActivities', 1)->assertJsonPath('keptActivities', 0)->assertJsonPath('keptTeams', []);
        $this->assertEqualsCanonicalizing([$acesso->id, $responsavel->id], TeamMember::admin()->where('tenantId', $t->id)->where('userId', $titular->id)->pluck('teamId')->all());
    }

    public function test_resposta_diz_em_que_equipes_a_pessoa_entrou_e_quantas_atividades_vieram_com_elas(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $bruno = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $prazos = $this->makeTeam($t->id, 'Prazos', [$ana->id]);
        $soProcesso = $this->makeTeam($t->id, 'Só processo', [$ana->id]);
        $this->newMatter($t->id, $titular->id, ['responsibleId' => null, 'responsibleTeamId' => $soProcesso->id]);
        foreach (['OPEN', 'OPEN', 'DONE'] as $status) {
            $this->tarefa($t->id, $titular->id, ['responsibleTeamId' => $prazos->id, 'status' => $status]);
        }
        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $bruno->id])->assertOk()
            ->assertJsonPath('transferredActivities', 0)
            ->assertJsonPath('joinedTeams', [['id' => $prazos->id, 'name' => 'Prazos', 'openActivities' => 2], ['id' => $soProcesso->id, 'name' => 'Só processo', 'openActivities' => 0]]);
    }

    public function test_serie_recorrente_continua_com_quem_recebeu_as_atividades(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $bruno = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Relatório mensal') + ['dueDate' => $this->addDays($this->spToday(), 2), 'responsibleId' => $ana->id, 'recurrenceRule' => 'MONTHLY'])->assertStatus(201);
        $serie = ActivitySeries::admin()->where('tenantId', $t->id)->firstOrFail();
        $this->assertSame($ana->id, $serie->responsibleId);
        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $bruno->id])->assertOk();
        $this->assertSame($bruno->id, ActivitySeries::admin()->find($serie->id)->responsibleId);
    }

    public function test_serie_de_processo_restrito_que_quem_recebe_nao_ve_fica_como_esta(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $bruno = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $restrito = $this->newMatter($t->id, $titular->id);
        $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Relatório mensal') + ['dueDate' => $this->addDays($this->spToday(), 2), 'responsibleId' => $ana->id, 'matterId' => $restrito->id, 'recurrenceRule' => 'MONTHLY'])->assertStatus(201);
        Matter::admin()->where('id', $restrito->id)->update(['visibility' => 'PRIVATE']);
        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $bruno->id])->assertOk()->assertJsonPath('transferredActivities', 0);
        $this->assertSame([$ana->id], ActivitySeries::admin()->where('tenantId', $t->id)->pluck('responsibleId')->all());
    }

    private function lembretes(string $tenantId): array
    {
        app(JobsService::class)->runNow('activities.alerts', ['tenantId' => $tenantId, 'now' => Carbon::now()->toIso8601String()]);

        return Alert::admin()->where('tenantId', $tenantId)->where('title', 'like', 'Prazo se aproximando%')->pluck('userId')->countBy()->all();
    }

    public function test_lembrete_ja_recebido_nao_se_repete_para_quem_continua(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        [$ana, $envolvido, $segue, $bruno] = array_map(fn () => $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'], range(1, 4));
        $equipe = $this->makeTeam($t->id, 'Prazos', [$ana->id]);
        $processo = $this->newMatter($t->id, $titular->id);
        RecordFollower::admin()->create(['tenantId' => $t->id, 'matterId' => $processo->id, 'userId' => $segue->id]);
        $aviso = ['alertAmount' => 3, 'alertUnit' => 'DAYS', 'matterId' => $processo->id];
        $this->tarefa($t->id, $titular->id, $aviso + ['responsibleId' => $ana->id])->participants()->create(['tenantId' => $t->id, 'userId' => $envolvido->id]);
        $this->tarefa($t->id, $titular->id, $aviso + ['responsibleTeamId' => $equipe->id]);
        $this->assertEquals([$ana->id => 2, $envolvido->id => 1, $segue->id => 2], $this->lembretes($t->id));

        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE', 'transferTo' => $bruno->id])->assertOk();
        $this->assertEquals([$ana->id => 2, $envolvido->id => 1, $segue->id => 2, $bruno->id => 2], $this->lembretes($t->id));
        // Quem sai agora passa a quem já foi avisado: ninguém recebe de novo.
        $c->patch('/office/members/'.$this->vinculo($t->id, $bruno->id), ['status' => 'INACTIVE', 'transferTo' => $segue->id])->assertOk()->assertJsonPath('transferredActivities', 1);
        $this->assertEquals([$ana->id => 2, $envolvido->id => 1, $segue->id => 2, $bruno->id => 2], $this->lembretes($t->id));
    }

    public function test_administrador_ja_avisado_no_lugar_de_quem_saiu_nao_recebe_de_novo_ao_assumir(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $this->tarefa($t->id, $titular->id, ['alertAmount' => 3, 'alertUnit' => 'DAYS', 'responsibleId' => $ana->id]);
        $c->patch('/office/members/'.$this->vinculo($t->id, $ana->id), ['status' => 'INACTIVE'])->assertOk();
        $this->assertSame([$titular->id => 1], $this->lembretes($t->id));
        $c->del('/office/members/'.$this->vinculo($t->id, $ana->id))->assertOk()->assertJsonPath('reassignedTo', $titular->id);
        $this->assertSame([$titular->id => 1], $this->lembretes($t->id));
    }

    public function test_recusa_transferir_para_quem_nao_pode_receber_ou_sem_desativar(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $ana = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $inativo = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $alheio = $this->createTenantWithOwner()['user'];
        $c->patch('/office/members/'.$this->vinculo($t->id, $inativo->id), ['status' => 'INACTIVE'])->assertOk();
        $id = $this->vinculo($t->id, $ana->id);
        foreach ([$ana->id, $inativo->id, $alheio->id, 'nada'] as $para) {
            $c->patch("/office/members/$id", ['status' => 'INACTIVE', 'transferTo' => $para])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'transferTo');
        }
        $c->patch("/office/members/$id", ['transferTo' => $titular->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'transferTo');
        $this->assertSame('ACTIVE', Membership::admin()->find($id)->status);
    }
}
