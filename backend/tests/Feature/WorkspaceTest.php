<?php

namespace Tests\Feature;

use App\Core\Shared\Schemas\Workspace;
use App\Models\Activity;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\SignatureEnvelope;
use App\Models\Team;
use App\Models\TeamMember;
use Illuminate\Support\Carbon;
use Tests\TestCase;

class WorkspaceTest extends TestCase
{
    use ActivitiesHelpers;

    private function date(int $offset): Carbon
    {
        return Carbon::parse($this->addDays($this->spToday(), $offset).'T00:00:00Z');
    }

    private function start(int $offset): Carbon
    {
        return Carbon::parse($this->addDays($this->spToday(), $offset).'T03:00:00Z');
    }

    public function test_minhas_atividades_concluidas_atrasadas_e_a_concluir_por_tipo(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $list = $this->defaultList($c);
        $today = $this->spToday();
        $empty = $c->get('/dashboards/my-activities?period=MONTH');
        $this->assertSame([0, 0, 0], [$empty->json('concluded'), $empty->json('overdue'), $empty->json('open')]);
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Hoje') + ['taskListId' => $list, 'responsibleId' => $user->id, 'dueDate' => $today]);
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Atrasada') + ['taskListId' => $list, 'responsibleId' => $user->id, 'dueDate' => $this->addDays($today, -1)]);
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Feito') + ['dueDate' => $today, 'responsibleId' => $user->id])->json('id');
        $c->post("/activities/$d/complete");
        $r = $c->get('/dashboards/my-activities?period=TODAY');
        $r->assertOk();
        $this->assertSame([1, 1, 1], [$r->json('concluded'), $r->json('overdue'), $r->json('open')]);
        $byType = array_column($r->json('byType'), null, 'type');
        $this->assertSame(1, $byType['DEADLINE']['concluded']);
        $this->assertSame([1, 1], [$byType['TASK']['open'], $byType['TASK']['overdue']]);
    }

    public function test_lembretes_estatisticas_e_processos_recentes(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $today = $this->spToday();
        $c->post('/activities', $this->catalogTitle($c, 'EVENT', 'Hoje 15h') + ['startAt' => "{$today}T18:00:00.000Z", 'endAt' => "{$today}T19:00:00.000Z", 'responsibleId' => $user->id]);
        $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Amanhã') + ['dueDate' => $this->addDays($today, 1), 'responsibleId' => $user->id]);
        for ($i = 2; $i < 9; $i++) {
            $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', "Futuro $i") + ['dueDate' => $this->addDays($today, $i), 'responsibleId' => $user->id]);
        }
        $r = $c->get('/workspace/reminders');
        $this->assertSame(['Hoje 15h'], array_column($r->json('today'), 'title'));
        $this->assertSame(['Amanhã'], array_column($r->json('tomorrow'), 'title'));
        $this->assertCount(5, $r->json('future'));
        $this->assertSame('Futuro 2', $r->json('future.0.title'));
        $this->assertSame($today, $r->json('today.0.dueDate'));
        $this->assertArrayNotHasKey('matterId', $r->json('today.0'));

        $m = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'CASE', 'title' => 'Caso '.self::uid(), 'responsibleId' => $user->id, 'createdById' => $user->id, 'isImportant' => true]);
        $s = $c->get('/workspace/statistics');
        $s->assertOk();
        $this->assertSame([0, '0'], [$s->json('activeConsultations'), $s->json('honorariesToBill')]);
        $ms = $c->get('/workspace/matters');
        $this->assertSame($m->id, $ms->json('0.id'));
        $this->assertTrue($ms->json('0.isImportant'));
    }

    public function test_calendario_conta_compromissos_por_dia_com_limites_de_brasilia_e_do_mes(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $activity = ['tenantId' => $tenant->id, 'createdById' => $user->id, 'responsibleId' => $user->id, 'title' => 'Compromisso', 'type' => 'TASK'];
        // O dia 30 é gravado antes do dia 1: a resposta sai em ordem de data, não na ordem das linhas.
        $rows = [
            ['dueDate' => '2026-11-30T00:00:00Z'],
            ['dueDate' => '2026-11-30T00:00:00Z', 'type' => 'DEADLINE'],
            ['dueDate' => '2026-11-01T00:00:00Z'],
            // 02h59 UTC do dia 1 ainda é 31/10 em Brasília; 02h59 UTC do dia 2 ainda é 01/11.
            ['type' => 'EVENT', 'startAt' => '2026-11-01T02:59:00Z'],
            ['type' => 'EVENT', 'startAt' => '2026-11-02T02:59:00Z'],
            ['type' => 'EVENT', 'startAt' => '2026-12-01T03:00:00Z'],
            ['dueDate' => '2026-10-31T00:00:00Z'],
            ['dueDate' => '2026-12-01T00:00:00Z'],
            ['dueDate' => '2026-11-10T00:00:00Z', 'status' => 'DONE'],
            ['dueDate' => '2026-11-10T00:00:00Z', 'type' => 'RECORD'],
            ['dueDate' => '2026-11-10T00:00:00Z', 'deletedAt' => Carbon::now()],
        ];
        foreach ($rows as $row) {
            foreach (['dueDate', 'startAt'] as $f) {
                if (isset($row[$f])) {
                    $row[$f] = Carbon::parse($row[$f]);
                }
            }
            Activity::admin()->create($row + $activity);
        }
        $r = $c->get('/workspace/calendar?month=2026-11');
        $r->assertOk();
        $this->assertSame('{"days":{"2026-11-01":2,"2026-11-30":2}}', $r->getContent());
        $this->assertTrue(Workspace::workspaceCalendar()->safeParse($r->json())['success']);
        $c->get('/workspace/calendar?month=2026-13')->assertStatus(422);
        ['client' => $empty] = $this->createTenantWithOwner();
        $this->assertSame('{"days":{}}', $empty->get('/workspace/calendar?month=2026-11')->getContent());
    }

    public function test_resume_compromissos_e_processos_com_limites_de_brasilia(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $activity = ['tenantId' => $tenant->id, 'createdById' => $user->id, 'responsibleId' => $user->id, 'title' => 'Compromisso', 'type' => 'TASK'];
        $rows = [
            ['dueDate' => $this->date(0)],
            ['type' => 'EVENT', 'startAt' => $this->start(0)],
            ['type' => 'HEARING', 'startAt' => $this->start(1)->subMillisecond()],
            ['dueDate' => $this->date(-1)],
            ['type' => 'EVENT', 'startAt' => $this->start(0)->subMillisecond()],
            ['dueDate' => $this->date(1)],
            ['dueDate' => $this->date(7)],
            ['type' => 'HEARING', 'startAt' => $this->start(7)],
            ['dueDate' => $this->date(8)],
            ['dueDate' => $this->date(0), 'status' => 'DONE'],
            ['dueDate' => $this->date(0), 'status' => 'CANCELED'],
            ['dueDate' => $this->date(0), 'deletedAt' => Carbon::now()],
            [],
        ];
        foreach ($rows as $row) {
            Activity::admin()->create($row + $activity);
        }
        $matter = ['tenantId' => $tenant->id, 'responsibleId' => $user->id, 'createdById' => $user->id, 'title' => 'Processo', 'type' => 'LAWSUIT'];
        $mk = static fn (array $extra = []) => Matter::admin()->create($extra + $matter);
        [$withToday, $closedToday, $recent, $old, $closedOld, $boundary, $deleted, $importedOld] = [
            $mk(), $mk(['status' => 'CLOSED']), $mk(), $mk(), $mk(['status' => 'CLOSED']), $mk(), $mk(['deletedAt' => Carbon::now()]), $mk(),
        ];
        $mk(); // Ativo sem nenhum andamento.
        $mk(['status' => 'CLOSED']);
        $movement = ['tenantId' => $tenant->id, 'source' => 'MANUAL', 'contentHtml' => '<p>Andamento</p>'];
        $at = static fn (Carbon $when) => ['createdAt' => $when, 'occurredAt' => $when];
        foreach ([
            ['matterId' => $withToday->id] + $at($this->start(0)),
            ['matterId' => $withToday->id] + $at($this->start(0)->addMillisecond()),
            ['matterId' => $closedToday->id] + $at($this->start(0)),
            ['matterId' => $recent->id] + $at($this->start(0)->subMillisecond()),
            ['matterId' => $old->id] + $at($this->start(-60)->subMillisecond()),
            ['matterId' => $closedOld->id] + $at($this->start(-60)->subMillisecond()),
            ['matterId' => $boundary->id] + $at($this->start(-60)),
            ['matterId' => $deleted->id] + $at($this->start(0)),
            // Andamento antigo importado hoje: é novo hoje, mas o processo segue parado.
            ['matterId' => $importedOld->id, 'createdAt' => $this->start(0), 'occurredAt' => $this->start(-90)],
        ] as $row) {
            Movement::admin()->create($row + $movement);
        }
        $response = $c->get('/workspace/summary');
        $response->assertOk();
        $this->assertTrue(Workspace::workspaceSummary()->safeParse($response->json())['success']);
        $this->assertSame([
            'commitments' => ['today' => 3, 'overdue' => 2, 'next7Days' => 3],
            'matters' => ['newMovementsToday' => 3, 'withoutMovements30dActive' => 4, 'withoutMovements60dActive' => 3],
            'signatures' => ['pending' => 0, 'signedToday' => 0, 'canceled' => 0],
        ], $response->json());
    }

    public function test_filtra_blocos_por_responsaveis_e_respeita_privacidade_e_isolamento(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $common = ['tenantId' => $tenant->id, 'responsibleId' => $user->id, 'createdById' => $user->id];
        $private = Matter::admin()->create($common + ['type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE']);
        Matter::admin()->create(['type' => 'LAWSUIT', 'title' => 'Público', 'responsibleId' => $colleagueUser->id] + $common);
        $activity = $common + ['type' => 'TASK', 'title' => 'Hoje', 'dueDate' => $this->date(0)];
        Activity::admin()->create($activity);
        Activity::admin()->create(['responsibleId' => $colleagueUser->id] + $activity);
        Activity::admin()->create(['responsibleId' => $colleagueUser->id, 'matterId' => $private->id] + $activity);
        $summary = static fn ($client, string $q = '') => $client->get("/workspace/summary$q");
        $assert = function ($response, int $today, int $matters) {
            $this->assertSame($today, $response->json('commitments.today'));
            $this->assertSame($matters, $response->json('matters.withoutMovements60dActive'));
        };
        $assert($summary($c), 3, 2);
        $assert($summary($c, '?responsibleIds='.$user->id), 1, 1);
        $assert($summary($c, '?responsibleIds='.$user->id.','.$colleagueUser->id), 3, 2);
        $assert($summary($colleague, '?responsibleIds='.$colleagueUser->id), 1, 1);
        ['client' => $other] = $this->createTenantWithOwner();
        $this->assertSame([
            'commitments' => ['today' => 0, 'overdue' => 0, 'next7Days' => 0],
            'matters' => ['newMovementsToday' => 0, 'withoutMovements30dActive' => 0, 'withoutMovements60dActive' => 0],
            'signatures' => ['pending' => 0, 'signedToday' => 0, 'canceled' => 0],
        ], $summary($other, '?responsibleIds='.$user->id)->json());
    }

    public function test_conta_envelopes_respeitando_remetentes_e_documentos_visiveis(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $common = ['tenantId' => $tenant->id, 'responsibleId' => $user->id, 'createdById' => $user->id];
        $matter = Matter::admin()->create($common + ['type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE']);
        $doc = $common + ['kind' => 'FILE', 'description' => 'Documento para assinatura'];
        $document = Document::admin()->create($doc);
        $privateDocument = Document::admin()->create($doc + ['matterId' => $matter->id]);
        $deletedDocument = Document::admin()->create($doc + ['deletedAt' => Carbon::now()]);
        $start = Carbon::parse($this->spToday().'T03:00:00Z');
        $next = $start->copy()->addDay();
        $mk = fn (array $extra = []) => SignatureEnvelope::admin()->create($extra + ['tenantId' => $tenant->id, 'createdById' => $user->id, 'documentId' => $document->id, 'title' => 'Envelope', 'publicCode' => self::uid().self::uid()]);
        $mk(['status' => 'IN_PROGRESS']);
        $mk(['status' => 'IN_PROGRESS', 'createdById' => $colleagueUser->id]);
        $mk(['status' => 'IN_PROGRESS', 'documentId' => $privateDocument->id]);
        $mk(['status' => 'COMPLETED', 'completedAt' => $start]);
        $mk(['status' => 'COMPLETED', 'completedAt' => $next->copy()->subMillisecond()]);
        $mk(['status' => 'COMPLETED', 'completedAt' => $start->copy()->subMillisecond()]);
        $mk(['status' => 'COMPLETED', 'completedAt' => $next]);
        $mk(['status' => 'CANCELED']);
        $mk(['status' => 'DRAFT']);
        $mk(['status' => 'REFUSED']);
        $mk(['status' => 'EXPIRED']);
        $mk(['status' => 'IN_PROGRESS', 'deletedAt' => Carbon::now()]);
        $mk(['status' => 'IN_PROGRESS', 'documentId' => $deletedDocument->id]);
        $this->assertSame(['pending' => 3, 'signedToday' => 2, 'canceled' => 1], $c->get('/workspace/summary')->json('signatures'));
        $this->assertSame(['pending' => 2, 'signedToday' => 2, 'canceled' => 1], $c->get('/workspace/summary?responsibleIds='.$user->id)->json('signatures'));
        $this->assertSame(['pending' => 1, 'signedToday' => 0, 'canceled' => 0], $c->get('/workspace/summary?responsibleIds='.$colleagueUser->id)->json('signatures'));
        $this->assertSame(['pending' => 2, 'signedToday' => 2, 'canceled' => 1], $colleague->get('/workspace/summary')->json('signatures'));
        ['client' => $other] = $this->createTenantWithOwner();
        $this->assertSame(['pending' => 0, 'signedToday' => 0, 'canceled' => 0], $other->get('/workspace/summary')->json('signatures'));
    }

    public function test_filtra_o_resumo_por_responsaveis_mantendo_visibilidade(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'CASE', 'title' => 'Caso privado', 'responsibleId' => $user->id, 'createdById' => $user->id, 'visibility' => 'PRIVATE']);
        $common = ['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => 'Atividade do resumo', 'createdById' => $user->id, 'dueDate' => $this->date(0)];
        Activity::admin()->create($common + ['responsibleId' => $user->id]);
        Activity::admin()->create($common + ['responsibleId' => $colleagueUser->id]);
        Activity::admin()->create(['dueDate' => $this->date(-1), 'responsibleId' => $colleagueUser->id] + $common);
        Activity::admin()->create($common + ['responsibleId' => $colleagueUser->id, 'status' => 'DONE']);
        Activity::admin()->create($common + ['responsibleId' => $colleagueUser->id, 'matterId' => $matter->id]);
        $get = fn ($client, string $q) => array_map(fn ($k) => $client->get("/dashboards/my-activities?period=TODAY$q")->json($k), ['open', 'overdue', 'concluded']);
        $this->assertSame([1, 0, 0], $get($c, ''));
        $this->assertSame([3, 1, 1], $get($c, '&scope=ALL'));
        $this->assertSame([2, 1, 1], $get($c, '&responsibleIds='.$colleagueUser->id));
        $this->assertSame([3, 1, 1], $get($c, '&responsibleIds='.$user->id.','.$colleagueUser->id));
        $this->assertSame([1, 1, 1], $get($colleague, '&responsibleIds='.$colleagueUser->id));
        ['client' => $other] = $this->createTenantWithOwner();
        $this->assertSame([0, 0, 0], $get($other, '&scope=ALL&responsibleIds='.$colleagueUser->id));
    }

    public function test_estatisticas_ocultam_valores_de_quem_nao_tem_acesso(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $denied] = $this->addMember($tenant->id, 'COLLABORATOR');
        ['client' => $allowed] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER', ['canAccessHonoraries' => true]);
        $common = ['tenantId' => $tenant->id, 'responsibleId' => $user->id, 'createdById' => $user->id];
        $matter = Matter::admin()->create($common + ['type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE']);
        $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $user->id]);
        Honorary::admin()->create(['tenantId' => $tenant->id, 'responsibleId' => $user->id, 'clientId' => $contact->id, 'kind' => 'FIXED', 'description' => 'Sigiloso', 'value' => '123.45']);
        Document::admin()->create($common + ['matterId' => $matter->id, 'kind' => 'LINK', 'description' => 'Privado', 'url' => 'https://example.test']);
        Movement::admin()->create(['tenantId' => $tenant->id, 'matterId' => $matter->id, 'source' => 'MANUAL', 'contentHtml' => 'Privado', 'occurredAt' => Carbon::now()]);
        $hidden = $denied->get('/workspace/statistics');
        $hidden->assertOk();
        $this->assertTrue(Workspace::workspaceStatistics()->safeParse($hidden->json())['success']);
        $this->assertSame([null, null, 0, 0], [$hidden->json('honorariesToBill'), $hidden->json('expensesToBill'), $hidden->json('documents30d'), $hidden->json('movements30d')]);
        $own = $c->get('/workspace/statistics');
        $this->assertSame(['123.45', 1, 1], [$own->json('honorariesToBill'), $own->json('documents30d'), $own->json('movements30d')]);
        $partial = $allowed->get('/workspace/statistics');
        $this->assertSame(['123.45', 0, 0], [$partial->json('honorariesToBill'), $partial->json('documents30d'), $partial->json('movements30d')]);
        ['client' => $other] = $this->createTenantWithOwner();
        $foreign = $other->get('/workspace/statistics');
        $this->assertSame(['0', 0, 0], [$foreign->json('honorariesToBill'), $foreign->json('documents30d'), $foreign->json('movements30d')]);
        $this->assertNotNull(Team::class);
        $this->assertNotNull(TeamMember::class);
    }
}
