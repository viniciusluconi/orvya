<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Support\MemberRemoval;
use App\Core\Support\UserDeletion;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Membership;
use App\Models\TaskList;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Quem sai do escritório: o que era só dele, ou de uma equipe que ficaria vazia, passa a um administrador, que é avisado. */
class Lote07EquipeSaidaTest extends TestCase
{
    use ActivitiesHelpers;

    private function prazo(string $tenantId, string $criador, array $dados): Activity
    {
        return Activity::admin()->create($dados + ['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => 'Contestação', 'status' => 'OPEN', 'createdById' => $criador, 'dueDate' => $this->addDays($this->spToday(), 2), 'alertAmount' => 3, 'alertUnit' => 'DAYS']);
    }

    private function vinculo(string $tenantId, string $userId): string
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->value('id');
    }

    /** @return list<array{0: string, 1: string|null}> */
    private function avisos(string $userId): array
    {
        return Alert::admin()->where('userId', $userId)->orderBy('createdAt')->get()->map(static fn (Alert $a) => [$a->title, $a->body])->all();
    }

    public function test_equipe_que_ficaria_sem_ninguem_ativo_recebe_quem_assume(): void
    {
        ['user' => $titular, 'tenant' => $t, 'client' => $c] = $this->createTenantWithOwner();
        $sai = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $inativo = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        Membership::admin()->where('id', $this->vinculo($t->id, $inativo->id))->update(['status' => 'INACTIVE']);
        $colega = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $prazos = $this->makeTeam($t->id, 'Prazos', [$sai->id, $inativo->id]);
        $comGente = $this->makeTeam($t->id, 'Com gente', [$sai->id, $colega->id]);
        $semNada = $this->makeTeam($t->id, 'Sem nada em aberto', [$sai->id]);
        $a = $this->prazo($t->id, $titular->id, ['responsibleTeamId' => $prazos->id, 'alertSentAt' => Carbon::now()]);
        $this->prazo($t->id, $titular->id, ['responsibleTeamId' => $comGente->id]);
        $this->prazo($t->id, $titular->id, ['responsibleTeamId' => $semNada->id, 'status' => 'DONE']);

        $c->del('/office/members/'.$this->vinculo($t->id, $sai->id))->assertOk()->assertJsonPath('reassignedTo', $titular->id);
        $membros = collect($c->get('/office/teams')->json())->mapWithKeys(static fn ($e) => [$e['name'] => array_column($e['members'], 'userId')])->all();
        $this->assertEqualsCanonicalizing([$inativo->id, $titular->id], $membros['Prazos']);
        $this->assertSame([$colega->id], $membros['Com gente']);
        $this->assertSame([], $membros['Sem nada em aberto']);
        $this->assertNotNull(AuditLog::admin()->where('tenantId', $t->id)->where('action', 'team.update')->where('entityId', $prazos->id)->first());

        // O lembrete que só quem saiu recebeu volta a valer para quem assumiu.
        app(JobsService::class)->runNow('activities.alerts', ['tenantId' => $t->id, 'now' => Carbon::now()->toIso8601String()]);
        $this->assertSame([$titular->id], Alert::admin()->where('activityId', $a->id)->pluck('userId')->all());
    }

    public function test_sem_administrador_ativo_a_equipe_que_ficaria_vazia_impede_a_exclusao(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        $sai = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $equipe = $this->makeTeam($t->id, 'Prazos', [$sai->id]);
        $this->newMatter($t->id, $titular->id, ['responsibleId' => null, 'responsibleTeamId' => $equipe->id]);
        TaskList::admin()->where('tenantId', $t->id)->where('ownerId', $sai->id)->delete();
        Tenant::admin()->where('id', $t->id)->update(['ownerUserId' => null]);
        Membership::admin()->where('id', $this->vinculo($t->id, $titular->id))->update(['status' => 'INACTIVE']);
        try {
            Db::adminTx(fn () => MemberRemoval::removeOfficeMembership($t->id, $this->vinculo($t->id, $sai->id)));
            $this->fail('A equipe ficaria com um processo ativo e ninguém.');
        } catch (AppError $e) {
            $this->assertSame('REASSIGNMENT_REQUIRED', $e->errorCode);
        }
        // A tela da própria conta diz antes que não dá para excluir.
        $this->clientFor($sai->id, $t->id)->get('/me/account-deletion')->assertOk()->assertJsonPath('mode', 'BLOCKED')->assertJsonPath('reasons.0.code', 'REASSIGNMENT_REQUIRED');
    }

    public function test_quem_recebe_as_responsabilidades_e_avisado_uma_vez_com_a_contagem(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        $outroAdmin = $this->addMember($t->id, 'COORDINATOR', ['isAdmin' => true])['user'];
        $sai = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $equipe = $this->makeTeam($t->id, 'Prazos', [$sai->id]);
        $a = $this->prazo($t->id, $titular->id, ['responsibleId' => $sai->id]);
        $this->prazo($t->id, $titular->id, ['responsibleId' => $sai->id, 'status' => 'DONE']);
        $this->prazo($t->id, $titular->id, ['responsibleTeamId' => $equipe->id]);
        $this->newMatter($t->id, $sai->id);
        Consultation::admin()->create(['tenantId' => $t->id, 'subject' => 'Consulta', 'clientIds' => [], 'responsibleId' => $sai->id, 'createdById' => $titular->id, 'status' => 'ACTIVE']);

        Db::adminTx(fn () => UserDeletion::deleteWithinTransaction(User::admin()->lockForUpdate()->findOrFail($sai->id), app(AuditService::class), 'user.self_delete'));
        $this->assertSame([["As responsabilidades de {$sai->name} passaram para você", '1 atividade em aberto, 1 processo ativo e 1 atendimento em andamento. Você também entrou na equipe Prazos, que ficaria sem ninguém ativo.']], $this->avisos($titular->id));
        $this->assertSame([], $this->avisos($outroAdmin->id));
        $this->assertSame(["Responsável alterado de \"{$sai->name}\" para \"{$titular->name}\" com a saída de {$sai->name} do escritório."], Comment::admin()->where('activityId', $a->id)->pluck('text')->all());
    }

    public function test_quem_exclui_pela_lista_nao_recebe_aviso_e_quem_nada_deixa_nao_gera_aviso(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        $admin = $this->addMember($t->id, 'COORDINATOR', ['isAdmin' => true]);
        $com = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $sem = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $this->prazo($t->id, $titular->id, ['responsibleId' => $com->id]);
        $admin['client']->del('/office/members/'.$this->vinculo($t->id, $com->id))->assertOk()->assertJsonPath('reassignedTo', $admin['user']->id);
        Db::adminTx(fn () => MemberRemoval::removeOfficeMembership($t->id, $this->vinculo($t->id, $sem->id)));
        $this->assertSame([[], []], [$this->avisos($admin['user']->id), $this->avisos($titular->id)]);
    }
}
