<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Models\Activity;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Team;
use App\Models\TeamMember;
use App\Modules\Dashboards\DashboardsService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

class DashboardsTest extends TestCase
{
    use ActivitiesHelpers;

    public function test_visao_geral_estrategica_pessoais_e_analise_conferem_com_os_dados(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $member] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $t = $tenant->id;
        $mk = fn (string $responsibleId, array $extra = []) => Matter::admin()->create($extra + ['tenantId' => $t, 'type' => 'LAWSUIT', 'title' => 'P '.self::uid(), 'responsibleId' => $responsibleId, 'createdById' => $user->id]);
        $m1 = $mk($user->id);
        $mk($user->id);
        $mk($member->id, ['type' => 'CASE']);
        $mk($member->id, ['status' => 'CLOSED', 'closedAt' => Carbon::now()]);
        foreach ([0, 1, 2] as $i) {
            Movement::admin()->create(['tenantId' => $t, 'matterId' => $m1->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now()->subDays($i), 'contentHtml' => '<p>Andamento</p>']);
        }
        $yesterday = Carbon::parse($this->addDays($this->spToday(), -1).'T00:00:00Z');
        $act = fn (array $data) => Activity::admin()->create($data + ['tenantId' => $t, 'createdById' => $user->id, 'title' => 'A '.self::uid()]);
        $act(['type' => 'DEADLINE', 'responsibleId' => $user->id, 'dueDate' => $yesterday]);
        $act(['type' => 'DEADLINE', 'responsibleId' => $user->id, 'dueDate' => $yesterday]);
        $act(['type' => 'TASK', 'responsibleId' => $member->id, 'dueDate' => $yesterday]);
        $act(['type' => 'HEARING', 'responsibleId' => $member->id, 'startAt' => Carbon::now()->subDays(2)]);
        $act(['type' => 'TASK', 'responsibleId' => $user->id, 'dueDate' => Carbon::parse($this->spToday().'T00:00:00Z')]); // hoje: não está atrasada
        for ($i = 0; $i < 3; $i++) {
            $act(['type' => 'TASK', 'responsibleId' => $user->id, 'status' => 'DONE', 'completedAt' => Carbon::now(), 'completedById' => $user->id]);
        }
        $act(['type' => 'EVENT', 'responsibleId' => $member->id, 'status' => 'DONE', 'completedAt' => Carbon::now(), 'startAt' => Carbon::now()]);

        $o = $c->get('/dashboards/overview');
        $o->assertOk();
        foreach (['DEADLINE' => 2, 'TASK' => 1, 'HEARING' => 1, 'EVENT' => 0, 'total' => 4] as $key => $value) {
            $this->assertSame($value, $o->json("overdue.totals.$key"), $key);
        }
        $mine = array_values(array_filter($o->json('overdue.byResponsible'), static fn ($r) => $r['userId'] === $user->id))[0];
        $this->assertSame([2, 2], [$mine['DEADLINE'], $mine['total']]);
        $this->assertSame([3, 1, 2], [$o->json('movement.active'), $o->json('movement.withMovement'), $o->json('movement.withoutMovement')]);
        $this->assertCount(12, $o->json('movement.weekly'));
        $monthly = $o->json('movement.monthly');
        $this->assertGreaterThanOrEqual(1, end($monthly)['count']);
        $this->assertSame(3, $o->json('matters.current'));
        $this->assertCount(3, $o->json('matters.months'));
        $this->assertSame([2, 1], [$o->json('matters.lawsuits'), $o->json('matters.cases')]);

        $s = $c->get('/dashboards/strategic?period=month');
        $s->assertOk();
        $this->assertTrue($s->json('movementByResponsible.insufficient')); // só 2 responsáveis
        foreach (['TASK' => 3, 'EVENT' => 1, 'total' => 4] as $key => $value) {
            $this->assertSame($value, $s->json("doneByResponsible.totals.$key"));
        }
        $this->assertSame(3, $s->json('activeMattersByResponsible.total'));
        $this->assertSame([$user->id, 2], [$s->json('activeMattersByResponsible.items.0.userId'), $s->json('activeMattersByResponsible.items.0.count')]);
        $createdClosed = $s->json('mattersCreatedClosed');
        $this->assertSame([4, 1], [end($createdClosed)['created'], end($createdClosed)['closed']]);

        $f = $c->get('/dashboards/strategic?period=month&responsibleIds='.$member->id);
        $this->assertSame(1, $f->json('doneByResponsible.totals.total'));

        $p = $c->get('/dashboards/personal');
        $this->assertCount(12, $p->json('months'));
        $this->assertSame([3, 3], [$p->json('totals.TASK'), $p->json('totals.total')]);

        $a = $c->get('/dashboards/activities?period=month');
        $this->assertSame(4, $a->json('done.totals.total'));
        $this->assertNotEmpty($a->json('toDo.byResponsible'));

        $ob = $c->get('/dashboards/onboarding-status');
        $this->assertSame([true, true, true, false], [$ob->json('hasActivity'), $ob->json('hasMatter'), $ob->json('hasInvitedUser'), $ob->json('hasMonitor')]);
        $this->assertFalse($ob->json('hasFilteredKanban'));

        // outro escritório não enxerga nada
        ['client' => $other] = $this->createTenantWithOwner();
        $oo = $other->get('/dashboards/overview');
        $this->assertSame(0, $oo->json('overdue.totals.total'));
        $this->assertSame(0, $oo->json('matters.current'));
    }

    public function test_agregacoes_excluem_processos_privados_e_atividades_invisiveis(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $common = ['tenantId' => $tenant->id, 'responsibleId' => $user->id, 'createdById' => $user->id];
        $matter = Matter::admin()->create($common + ['type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE']);
        Movement::admin()->create(['tenantId' => $tenant->id, 'matterId' => $matter->id, 'occurredAt' => Carbon::now(), 'source' => 'MANUAL', 'contentHtml' => 'Privado']);
        Activity::admin()->create($common + ['matterId' => $matter->id, 'type' => 'TASK', 'title' => 'Privada', 'dueDate' => Carbon::parse($this->addDays($this->spToday(), -1).'T00:00:00Z')]);
        Activity::admin()->create(['responsibleId' => $colleagueUser->id, 'matterId' => $matter->id, 'type' => 'TASK', 'title' => 'Concluída privada', 'status' => 'DONE', 'completedAt' => Carbon::now()] + $common);
        $overview = $colleague->get('/dashboards/overview');
        $this->assertSame(0, $overview->json('overdue.totals.total'));
        $this->assertSame(0, $overview->json('movement.active'));
        foreach ($overview->json('movement.monthly') as $row) {
            $this->assertSame(0, $row['count']);
        }
        $this->assertSame(0, $overview->json('matters.current'));
        $strategic = $colleague->get('/dashboards/strategic?period=month');
        $this->assertSame(0, $strategic->json('activeMattersByResponsible.total'));
        $this->assertSame([], $strategic->json('movementByResponsible.items'));
        $this->assertSame(0, $strategic->json('doneByResponsible.totals.total'));
        foreach ($strategic->json('mattersCreatedClosed') as $row) {
            $this->assertSame(0, $row['created']);
        }
        $this->assertSame(0, $colleague->get('/dashboards/personal')->json('totals.total'));
        $this->assertSame(0, $colleague->get('/dashboards/activities?period=month')->json('done.totals.total'));
        $own = $c->get('/dashboards/overview');
        $this->assertSame([1, 1], [$own->json('matters.current'), $own->json('overdue.totals.total')]);
        Matter::admin()->where('id', $matter->id)->update(['visibility' => 'PUBLIC']);
        $this->assertSame(1, $colleague->get('/dashboards/overview')->json('matters.current'));
        $this->assertSame(1, $colleague->get('/dashboards/personal')->json('totals.total'));
        Matter::admin()->where('id', $matter->id)->update(['visibility' => 'TEAM']);
        $this->assertSame(0, $colleague->get('/dashboards/overview')->json('matters.current'));
        $team = Team::admin()->create(['tenantId' => $tenant->id, 'name' => 'Equipe autorizada']);
        TeamMember::admin()->create(['tenantId' => $tenant->id, 'teamId' => $team->id, 'userId' => $colleagueUser->id]);
        Matter::admin()->where('id', $matter->id)->update(['teamId' => $team->id]);
        $this->assertSame(1, $colleague->get('/dashboards/overview')->json('matters.current'));
        ['client' => $other] = $this->createTenantWithOwner();
        $this->assertSame(0, $other->get('/dashboards/overview')->json('matters.current'));
    }

    public function test_paineis_agrupam_pela_equipe_responsavel(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $a] = $this->addMember($tenant->id, 'COLLABORATOR');
        $team = $this->makeTeam($tenant->id, 'Contencioso', [$a->id]);
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Painel') + ['taskListId' => $this->defaultList($c), 'dueDate' => $this->spToday(), 'responsibleTeamId' => $team->id])->assertStatus(201);
        $d = $c->get('/dashboards/activities?period=month');
        $d->assertOk();
        $row = array_values(array_filter($d->json('toDo.byResponsible'), static fn ($r) => $r['userId'] === "team:{$team->id}"))[0];
        $this->assertSame(['Equipe Contencioso', 1], [$row['name'], $row['TASK']]);
    }

    public function test_onboarding_preserva_sinais_por_usuario_e_escritorio_em_uma_unica_leitura(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $other] = $this->addMember($tenant->id, 'COLLABORATOR');
        ['tenant' => $otherTenant] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $otherTenant->id, 'userId' => $user->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE']);
        $done = ['type' => 'TASK', 'status' => 'DONE'];
        Activity::admin()->create($done + ['tenantId' => $tenant->id, 'title' => 'Concluída', 'responsibleId' => $other->id, 'createdById' => $other->id, 'completedById' => $other->id]);
        Activity::admin()->create($done + ['tenantId' => $otherTenant->id, 'title' => 'Outro escritório', 'responsibleId' => $user->id, 'createdById' => $user->id, 'completedById' => $user->id]);
        $context = ['userId' => $user->id, 'member' => new MemberCtx($user->id, 'COORDINATOR', true, true, true, [])];
        $status = static fn () => Ctx::runAsTenant($tenant->id, static fn () => app(DashboardsService::class)->onboardingStatus(), $context);

        Db::app()->enableQueryLog();
        $first = $status();
        $log = array_column(Db::app()->getQueryLog(), 'query');
        Db::app()->disableQueryLog();
        // O colega tem um vínculo válido; os sinais de atividade continuam pessoais.
        $this->assertSame([false, false, true, false], [$first['hasActivity'], $first['hasCompletedActivity'], $first['hasInvitedUser'], $first['hasMatter']]);
        $this->assertCount(1, array_filter($log, static fn (string $sql) => str_contains($sql, 'hasImportantMatter')));
        $this->assertSame([], array_filter($log, static fn (string $sql) => stripos($sql, 'count(') !== false));

        Activity::admin()->create($done + ['tenantId' => $tenant->id, 'title' => 'Minha tarefa', 'responsibleId' => $user->id, 'createdById' => $user->id, 'completedById' => $user->id]);
        $updated = $status();
        $this->assertSame([true, true], [$updated['hasActivity'], $updated['hasCompletedActivity']]);
    }

    public function test_periodo_invalido_e_rotulos_do_periodo(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $c->get('/dashboards/strategic?period=decada')->assertStatus(422);
        $range = DashboardsService::periodRange('next30', strtotime('2026-11-10T15:00:00Z') * 1000);
        $this->assertSame('Próximos 30 dias', $range['label']);
        $this->assertSame((strtotime('2026-11-10T03:00:00Z')) * 1000, $range['from']);
        $this->assertSame((strtotime('2026-12-11T03:00:00Z')) * 1000, $range['to']);
        $month = DashboardsService::periodRange('month', strtotime('2026-11-10T15:00:00Z') * 1000);
        $this->assertSame((strtotime('2026-11-01T03:00:00Z')) * 1000, $month['from']);
        $this->assertSame((strtotime('2026-12-01T03:00:00Z')) * 1000, $month['to']);
        // segunda-feira 09/11/2026 inicia a semana de terça 10/11/2026
        $week = DashboardsService::periodRange('week', strtotime('2026-11-10T15:00:00Z') * 1000);
        $this->assertSame((strtotime('2026-11-09T03:00:00Z')) * 1000, $week['from']);
    }
}
