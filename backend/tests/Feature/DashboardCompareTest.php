<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\Team;
use App\Models\TeamMember;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

/** Painel comparativo: período livre × anterior, variação, corte por responsável e equipe, permissões e exportação. */
class DashboardCompareTest extends TestCase
{
    private function done(array $t, string $responsibleId, string $completedAt, array $extra = []): void
    {
        Activity::admin()->create($extra + [
            'tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => 'Tarefa '.self::uid(), 'status' => 'DONE',
            'completedAt' => Carbon::parse($completedAt.' 15:00:00'), 'responsibleId' => $responsibleId, 'createdById' => $t['user']->id,
        ]);
    }

    public function test_compara_com_o_periodo_anterior_e_corta_por_responsavel_e_equipe(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $ana = $this->addMember($tid, 'AUTONOMOUS_LAWYER');
        $bia = $this->addMember($tid, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tid, 'name' => 'Trabalhista']);
        TeamMember::admin()->create(['tenantId' => $tid, 'teamId' => $team->id, 'userId' => $bia['user']->id]);

        // Período: 01 a 10/11/2026; anterior: 22 a 31/10/2026.
        $this->done($t, $ana['user']->id, '2026-11-02');
        $this->done($t, $ana['user']->id, '2026-11-09', ['type' => 'DEADLINE']);
        $this->done($t, $ana['user']->id, '2026-10-25');
        $this->done($t, $bia['user']->id, '2026-11-05');
        $this->done($t, $bia['user']->id, '2026-10-20', []); // antes do período anterior: fora
        $m = Matter::admin()->create(['tenantId' => $tid, 'type' => 'CASE', 'title' => 'Caso', 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'responsibleTeamId' => $team->id, 'createdById' => $t['user']->id, 'createdAt' => Carbon::parse('2026-11-03 12:00:00')]);
        Movement::admin()->create(['tenantId' => $tid, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::parse('2026-11-04 12:00:00'), 'contentHtml' => '<p>x</p>']);
        Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Consulta', 'clientIds' => [], 'responsibleId' => $ana['user']->id, 'createdById' => $t['user']->id, 'createdAt' => Carbon::parse('2026-10-30 12:00:00')]);

        $r = $t['client']->get('/dashboards/compare?from=2026-11-01&to=2026-11-10')->assertOk();
        $this->assertSame(['from' => '2026-10-22', 'to' => '2026-10-31'], $r->json('previous'));
        $metrics = array_column($r->json('metrics'), null, 'key');
        $this->assertSame([3, 1, 200], [$metrics['activitiesDone']['current'], $metrics['activitiesDone']['previous'], $metrics['activitiesDone']['variation']]);
        $this->assertSame([1, 0, null], [$metrics['deadlinesDone']['current'], $metrics['deadlinesDone']['previous'], $metrics['deadlinesDone']['variation']]);
        $this->assertSame([1, 1], [$metrics['mattersCreated']['current'], $metrics['movements']['current']]);
        $this->assertSame([0, 1, -100], [$metrics['consultationsCreated']['current'], $metrics['consultationsCreated']['previous'], $metrics['consultationsCreated']['variation']]);
        $rows = array_column($r->json('rows'), null, 'key');
        $this->assertSame(['current' => 2, 'previous' => 1], $rows[$ana['user']->id]['values']['activitiesDone']);
        $this->assertSame('Equipe Trabalhista', $rows["team:{$team->id}"]['name']);

        // Corte pela equipe: os registros dela e os dos membros (Bia), sem os da Ana.
        $byTeam = $t['client']->get("/dashboards/compare?from=2026-11-01&to=2026-11-10&teamIds={$team->id}")->assertOk();
        $metrics = array_column($byTeam->json('metrics'), null, 'key');
        $this->assertSame([1, 1, 1], [$metrics['activitiesDone']['current'], $metrics['mattersCreated']['current'], $metrics['movements']['current']]);
        // Corte pela Bia: inclui a equipe dela.
        $byBia = $t['client']->get("/dashboards/compare?from=2026-11-01&to=2026-11-10&userIds={$bia['user']->id}")->json('metrics');
        $this->assertSame(1, array_column($byBia, null, 'key')['mattersCreated']['current']);

        $t['client']->get('/dashboards/compare?from=2026-11-10&to=2026-11-01')->assertStatus(422);
        $t['client']->get('/dashboards/compare?from=2025-01-01&to=2026-11-01')->assertStatus(422);
    }

    public function test_conta_so_o_que_a_pessoa_ve_e_exporta_csv_e_xlsx(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $ana = $this->addMember($tid, 'AUTONOMOUS_LAWYER');
        $private = Matter::admin()->create(['tenantId' => $tid, 'type' => 'CASE', 'title' => 'Sigiloso', 'status' => 'ACTIVE', 'visibility' => 'PRIVATE', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'createdAt' => Carbon::parse('2026-11-03 12:00:00')]);
        $this->done($t, $t['user']->id, '2026-11-02', ['matterId' => $private->id]);
        $this->done($t, $t['user']->id, '2026-11-02');

        $owner = array_column($t['client']->get('/dashboards/compare?from=2026-11-01&to=2026-11-10')->json('metrics'), null, 'key');
        $member = array_column($ana['client']->get('/dashboards/compare?from=2026-11-01&to=2026-11-10')->json('metrics'), null, 'key');
        $this->assertSame([2, 1], [$owner['activitiesDone']['current'], $owner['mattersCreated']['current']]);
        $this->assertSame([1, 0], [$member['activitiesDone']['current'], $member['mattersCreated']['current']]);

        $csv = $t['client']->get('/dashboards/compare/export?format=csv&from=2026-11-01&to=2026-11-10')->assertOk();
        $this->assertStringContainsString('text/csv', $csv->headers->get('Content-Type'));
        $lines = explode("\n", trim(substr($csv->getContent(), 3)));
        $this->assertStringStartsWith('Responsável;"Atividades concluídas (atual)"', $lines[0]);
        $this->assertStringStartsWith('Total;2;0;;', $lines[1]);
        // Nome que parece fórmula sai neutralizado; variação negativa continua número.
        Database::connection('admin')->table('User')->where('id', $t['user']->id)->update(['name' => '=1+1']);
        $this->done($t, $t['user']->id, '2026-10-25');
        $this->done($t, $t['user']->id, '2026-10-26');
        $this->done($t, $t['user']->id, '2026-10-27');
        $csv = (string) $t['client']->get('/dashboards/compare/export?format=csv&from=2026-11-01&to=2026-11-10')->getContent();
        $this->assertStringContainsString("\n'=1+1;2;3;-33,3;", $csv);
        $xlsx = $t['client']->get('/dashboards/compare/export?format=xlsx&from=2026-11-01&to=2026-11-10')->assertOk();
        $this->assertStringContainsString('spreadsheetml', $xlsx->headers->get('Content-Type'));
        $this->assertStringContainsString('comparativo-2026-11-01-a-2026-11-10.xlsx', (string) $xlsx->headers->get('Content-Disposition'));
    }
}
