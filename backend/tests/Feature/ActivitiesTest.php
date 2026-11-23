<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Matters;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Contact;
use App\Models\KanbanBoard;
use App\Models\KanbanColumn;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\OutboundMessage;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Models\Tenant;
use App\Modules\Activities\ActivityJobsService;
use App\Modules\Activities\ActivityPrint;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Reports\ReportData;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ActivitiesTest extends TestCase
{
    use ActivitiesHelpers;

    private function jobs(): JobsService
    {
        return app(JobsService::class);
    }

    public function test_cria_detalha_edita_com_if_match_exclui_e_restaura(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $taskListId = $this->defaultList($c);
        $r = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Revisar contrato') + ['taskListId' => $taskListId, 'responsibleId' => $user->id, 'priority' => 2]);
        $r->assertStatus(201);
        $this->assertSame(['canEdit' => true, 'canDelete' => true, 'canComplete' => true], $r->json('permissions'));
        $this->assertSame(1, $r->json('version'));
        $this->assertArrayNotHasKey('restrictedMatterId', $r->json());
        $this->assertArrayNotHasKey('participants', $r->json());
        $id = $r->json('id');

        $u = $c->put("/activities/$id", $this->catalogTitle($c, 'TASK', 'Revisar contrato (v2)'), ['If-Match' => '1']);
        $u->assertOk();
        $this->assertSame(2, $u->json('version'));
        $stale = $c->put("/activities/$id", ['title' => 'Outra'], ['If-Match' => '1']);
        $stale->assertStatus(409);
        $this->assertSame('VERSION_CONFLICT', $stale->json('error.code'));

        $list = $c->get('/activities?mine=true&types=TASK');
        $this->assertContains($id, array_column($list->json('items'), 'id'));

        $hist = $c->get("/activities/$id/history")->json();
        $this->assertNotEmpty(array_filter($hist, static fn ($h) => $h['kind'] === 'AUTOMATIC' && str_contains($h['text'], 'alterou o título')));

        $c->del("/activities/$id")->assertStatus(200)->assertJsonPath('deleted', 1);
        $c->get("/activities/$id")->assertStatus(404);
        $this->assertContains($id, array_column($c->get('/activities/trash')->json('items'), 'id'));
        $c->post("/activities/$id/restore")->assertStatus(200);
        $c->get("/activities/$id")->assertStatus(200);
    }

    public function test_vinculo_com_publicacao_exige_acesso_as_publicacoes(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $pub = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'DJEN', 'publishedAt' => Carbon::now(), 'content' => 'Intimação sintética']);
        ['client' => $col, 'user' => $colUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $colList = $this->defaultList($col);
        $col->post('/activities', $this->catalogTitle($col, 'TASK', 'Cumprir intimação') + ['taskListId' => $colList, 'responsibleId' => $colUser->id, 'sourcePublicationId' => $pub->id])->assertStatus(403);
        $title = $this->catalogTitle($c, 'TASK', 'Cumprir intimação');
        $list = $this->defaultList($c);
        $c->post('/activities', $title + ['taskListId' => $list, 'responsibleId' => $user->id, 'sourcePublicationId' => $pub->id])->assertStatus(201);
        $c->post('/activities', $title + ['taskListId' => $list, 'responsibleId' => $user->id, 'sourcePublicationId' => 'inexistente'])->assertStatus(422);
    }

    public function test_valida_campos_obrigatorios_por_tipo(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $paths = function (array $body) use ($c, $user) {
            $r = $c->post('/activities', $body + ['responsibleId' => $user->id, 'title' => 'X']);
            $r->assertStatus(422);

            return array_column($r->json('error.details.fieldErrors'), 'path');
        };
        $this->assertContains('taskListId', $paths(['type' => 'TASK']));
        $this->assertContains('dueDate', $paths(['type' => 'DEADLINE']));
        $h = $paths(['type' => 'HEARING']);
        $this->assertContains('startAt', $h);
        $this->assertContains('matterId', $h);
        $this->assertContains('endAt', $paths(['type' => 'EVENT', 'startAt' => '2026-11-10T13:00:00Z']));
        $this->assertContains('title', $paths(['type' => 'EVENT', 'title' => '', 'startAt' => '2026-11-10T13:00:00Z', 'endAt' => '2026-11-10T14:00:00Z']));
    }

    public function test_acao_rapida_de_prioridade_preserva_a_data(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Contestação') + ['dueDate' => '2026-12-01', 'responsibleId' => $user->id])->json();
        $added = $c->patch("/activities/{$d['id']}/quick", ['priority' => 1]);
        $added->assertOk();
        $this->assertSame([1, '2026-12-01'], [$added->json('priority'), $added->json('dueDate')]);
        $removed = $c->patch("/activities/{$d['id']}/quick", ['priority' => 0]);
        $this->assertSame([0, '2026-12-01'], [$removed->json('priority'), $removed->json('dueDate')]);
        $t = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Com data') + ['taskListId' => $this->defaultList($c), 'dueDate' => '2026-12-02', 'responsibleId' => $user->id])->json();
        $quick = $c->patch("/activities/{$t['id']}/quick", ['priority' => 1]);
        $this->assertSame([1, '2026-12-02'], [$quick->json('priority'), $quick->json('dueDate')]);
        $c->patch("/activities/{$t['id']}/quick", [])->assertStatus(422);
    }

    public function test_audiencia_exige_processo_e_deriva_a_data_do_inicio(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id);
        foreach ([['Ana Silva', 'Autor'], ['Banco Alfa', 'Réu']] as [$name, $roleName]) {
            $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'name' => $name, 'kind' => 'PERSON', 'createdById' => $user->id]);
            $role = StakeholderRole::admin()->create(['tenantId' => $tenant->id, 'name' => $roleName]);
            MatterParty::admin()->create(['tenantId' => $tenant->id, 'matterId' => $matter->id, 'contactId' => $contact->id, 'roleId' => $role->id]);
        }
        $r = $c->post('/activities', $this->catalogTitle($c, 'HEARING', 'Audiência de conciliação') + [
            'startAt' => '2026-11-20T17:30:00.000Z', 'endAt' => '2026-11-20T18:30:00.000Z', 'matterId' => $matter->id,
            'responsibleId' => $user->id, 'courthouse' => 'Fórum Central', 'courtRoom' => 'Sala 3', 'modality' => 'PRESENCIAL',
        ]);
        $r->assertStatus(201);
        $this->assertSame('2026-11-20', $r->json('dueDate'));
        $this->assertSame($matter->id, $r->json('breadcrumbs.0.id'));
        $this->assertSame('LAWSUIT', $r->json('breadcrumbs.0.type'));
        $parties = [['contactName' => 'Ana Silva', 'roleName' => 'Autor'], ['contactName' => 'Banco Alfa', 'roleName' => 'Réu']];
        $this->assertSame($parties, $r->json('matter.parties'));
        $this->assertSame($parties, $c->get('/activities/'.$r->json('id'))->json('matter.parties'));
    }

    public function test_acoes_rapidas_reagendar_concluir_reabrir_e_checklist(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $t = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Ligar para cliente') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id])->json();
        $id = $t['id'];
        $this->assertSame($this->addDays($this->spToday(), 1), $c->post("/activities/$id/reschedule", ['preset' => 'TOMORROW'])->json('dueDate'));
        $monday = $c->post("/activities/$id/reschedule", ['preset' => 'NEXT_MONDAY'])->json('dueDate');
        $this->assertSame('1', gmdate('w', strtotime("{$monday}T00:00:00Z")));
        $this->assertNull($c->post("/activities/$id/reschedule", ['preset' => 'NONE'])->json('dueDate'));
        $this->assertSame(2, $c->patch("/activities/$id/quick", ['priority' => 2])->json('priority'));
        $this->assertSame('DONE', $c->post("/activities/$id/complete")->json('status'));
        $this->assertSame('OPEN', $c->post("/activities/$id/reopen")->json('status'));

        $cl = $c->post("/activities/$id/checklists", ['title' => 'Documentos', 'items' => [['text' => 'RG'], ['text' => 'CPF']]]);
        $cl->assertStatus(201);
        $item = $cl->json('items.0');
        $this->assertFalse($item['done']);
        $tg = $c->patch("/activities/$id/checklists/{$cl->json('id')}/items/{$item['id']}", []);
        $this->assertTrue($tg->json('items.0.done'));
        $this->assertCount(1, $c->get("/activities/$id")->json('checklists'));
        $upd = $c->put("/activities/$id/checklists/{$cl->json('id')}", ['title' => 'Docs', 'items' => [['text' => 'Só RG', 'done' => true]]]);
        $upd->assertOk();
        $this->assertSame('Docs', $upd->json('title'));
        $c->del("/activities/$id/checklists/{$cl->json('id')}")->assertStatus(204);
        $this->assertSame([], $c->get("/activities/$id/checklists")->json());
    }

    public function test_prazo_nao_aceita_remover_data(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Contestação') + ['dueDate' => $this->addDays($this->spToday(), 10), 'responsibleId' => $user->id])->json();
        $r = $c->post("/activities/{$d['id']}/reschedule", ['preset' => 'NONE']);
        $r->assertStatus(422);
        $this->assertSame('DATE_REQUIRED', $r->json('error.code'));
    }

    public function test_exporta_xlsx_e_imprime_pdf(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $x = $c->get('/activities/export?from=2026-01-01&to=2026-12-31');
        $x->assertOk();
        $this->assertStringContainsString('spreadsheetml', $x->headers->get('Content-Type'));
        $this->assertStringStartsWith('PK', $x->getContent());
        $p = $c->get('/activities/print');
        $p->assertOk();
        $this->assertStringContainsString('pdf', $p->headers->get('Content-Type'));
        Http::assertSent(fn ($request) => str_contains($request->url(), '/v1/reports/pdf')
            && $request['title'] === 'Atividades'
            && $request['blocks'] === [['kind' => 'text', 'text' => 'Nenhuma atividade encontrada para os filtros selecionados.', 'muted' => true]]);

        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Peticionar') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id, 'dueDate' => $this->spToday()])->assertStatus(201);
        $c->get('/activities/print')->assertOk();
        Http::assertSent(fn ($request) => ($request['blocks'][0]['kind'] ?? null) === 'record' && $request['blocks'][0]['items'][0] === ['Atividade', 'Peticionar']);
    }

    public function test_impressao_recusa_truncar_silenciosamente(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        Activity::insertRows(array_map(static fn ($i) => ['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => "Agenda limitada $i", 'dueDate' => Carbon::parse('2026-10-28T00:00:00Z'), 'createdById' => $user->id, 'responsibleId' => $user->id, 'id' => "t-$i-".self::uid()], range(0, 3000)), 'admin');
        $r = $c->get('/activities?view=calendar&from=2026-10-28&to=2026-10-28');
        $r->assertOk();
        $this->assertCount(3000, $r->json('items'));
        $this->assertSame(3001, $r->json('total'));
        $this->assertTrue($r->json('truncated'));
        $p = $c->get('/activities/print?from=2026-10-28&to=2026-10-28');
        $p->assertStatus(422);
        $this->assertSame('REPORT_LIMIT', $p->json('error.code'));
    }

    public function test_recurso_de_outro_escritorio_responde_404(): void
    {
        ['client' => $a, 'user' => $userA] = $this->createTenantWithOwner();
        ['client' => $b, 'user' => $userB] = $this->createTenantWithOwner();
        $taskListId = $this->defaultList($a);
        $id = $a->post('/activities', $this->catalogTitle($a, 'TASK', 'Sigilo') + ['taskListId' => $taskListId, 'responsibleId' => $userA->id])->json('id');
        $b->get("/activities/$id")->assertStatus(404);
        $b->put("/activities/$id", ['title' => 'hack'])->assertStatus(404);
        $b->del("/activities/$id")->assertStatus(404);
        $b->post("/activities/$id/complete")->assertStatus(404);
        $this->assertNotContains($id, array_column($b->get('/activities?view=calendar')->json('items'), 'id'));
        // lista de tarefas de outro escritório não pode ser usada
        $b->post('/activities', $this->catalogTitle($b, 'TASK', 'x') + ['taskListId' => $taskListId, 'responsibleId' => $userB->id])->assertStatus(422);
    }

    public function test_atividade_de_processo_privado_fica_oculta(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $auto] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $priv = $this->newMatter($tenant->id, $user->id, ['visibility' => 'PRIVATE']);
        $id = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo sigiloso') + ['dueDate' => $this->addDays($this->spToday(), 3), 'matterId' => $priv->id, 'responsibleId' => $user->id])->json('id');
        $auto->get("/activities/$id")->assertStatus(404);
        $this->assertNotContains($id, array_column($auto->get('/activities?view=calendar')->json('items'), 'id'));
    }

    // ---------------- Matriz de permissões ----------------

    public function test_colaborador_nao_cria_prazo_edita_o_que_criou_e_conclui_se_responsavel(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $col, 'user' => $colUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $col->post('/activities', ['type' => 'DEADLINE', 'title' => 'Prazo', 'dueDate' => '2026-12-01', 'responsibleId' => $colUser->id])->assertStatus(403);
        $own = $col->post('/activities', $this->catalogTitle($col, 'TASK', 'Minha') + ['taskListId' => $this->defaultList($col), 'responsibleId' => $colUser->id]);
        $own->assertStatus(201);
        $col->put('/activities/'.$own->json('id'), $this->catalogTitle($col, 'TASK', 'Minha (editada)'))->assertStatus(200);

        $delegated = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Delegada') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $colUser->id])->json('id');
        $this->assertSame(['canEdit' => false, 'canDelete' => false, 'canComplete' => true], $col->get("/activities/$delegated")->json('permissions'));
        $col->put("/activities/$delegated", ['title' => 'x'])->assertStatus(403);
        $col->del("/activities/$delegated")->assertStatus(403);
        $col->post("/activities/$delegated/complete")->assertStatus(200);

        $dl = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo do coord') + ['dueDate' => '2026-12-01', 'responsibleId' => $colUser->id])->json('id');
        $col->post("/activities/$dl/complete")->assertStatus(403);
    }

    public function test_supervisionado_cria_prazo_e_nao_edita_prazo_delegado(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $sup, 'user' => $supUser] = $this->addMember($tenant->id, 'SUPERVISED_LAWYER');
        $mine = $sup->post('/activities', $this->catalogTitle($sup, 'DEADLINE', 'Meu prazo') + ['dueDate' => '2026-12-01', 'responsibleId' => $supUser->id]);
        $mine->assertStatus(201);
        $sup->post('/activities/'.$mine->json('id').'/complete')->assertStatus(200);
        $dl = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Delegado') + ['dueDate' => '2026-12-01', 'responsibleId' => $supUser->id])->json('id');
        $sup->put("/activities/$dl", ['title' => 'x'])->assertStatus(403);
        $sup->post("/activities/$dl/complete")->assertStatus(403);
        $t = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Envolvido') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $c->userId, 'participantIds' => [$supUser->id]])->json('id');
        $sup->post("/activities/$t/complete")->assertStatus(200);
        $sup->put("/activities/$t", ['title' => 'x'])->assertStatus(403);
    }

    public function test_autonomo_edita_e_conclui_prazo_em_que_e_responsavel(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $auto, 'user' => $autoUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $dl = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Delegado') + ['dueDate' => '2026-12-01', 'responsibleId' => $autoUser->id])->json('id');
        $auto->put("/activities/$dl", $this->catalogTitle($auto, 'DEADLINE', 'Delegado (ajustado)'))->assertStatus(200);
        $auto->post("/activities/$dl/complete")->assertStatus(200);
        $auto->del("/activities/$dl")->assertStatus(403);
    }

    public function test_coordenador_edita_conclui_e_exclui_de_qualquer_pessoa(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $auto, 'user' => $autoUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $dl = $auto->post('/activities', $this->catalogTitle($auto, 'DEADLINE', 'Do autônomo') + ['dueDate' => '2026-12-01', 'responsibleId' => $autoUser->id])->json('id');
        $c->put("/activities/$dl", $this->catalogTitle($c, 'DEADLINE', 'Revisado'))->assertStatus(200);
        $c->post("/activities/$dl/complete")->assertStatus(200);
        $c->del("/activities/$dl")->assertStatus(200);
    }

    // ---------------- Recorrência, comentários e alertas ----------------

    public function test_evento_semanal_gera_ocorrencias_e_esta_e_as_proximas_altera_as_seguintes(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $start = $this->addDays($this->spToday(), 1);
        $until = $this->addDays($start, 35);
        $title = $this->catalogTitle($c, 'EVENT', 'Reunião semanal');
        $r = $c->post('/activities', $title + ['startAt' => "{$start}T13:00:00.000Z", 'endAt' => "{$start}T14:00:00.000Z", 'responsibleId' => $user->id, 'recurrenceRule' => 'WEEKLY', 'recurrenceUntil' => $until]);
        $r->assertStatus(201);
        $rootId = $r->json('id');
        $series = fn () => array_values(array_filter($c->get('/activities?view=calendar&from='.$start.'&to='.$this->addDays($start, 60))->json('items'), static fn ($i) => $i['id'] === $rootId || $i['recurrenceParentId'] === $rootId));
        $list = $series();
        $this->assertCount(6, $list);
        foreach ($list as $item) {
            $this->assertSame($r->json('titleItemId'), $item['titleItemId']);
        }
        $third = $list[2];
        $u = $c->put("/activities/{$third['id']}?scope=following", $this->catalogTitle($c, 'EVENT', 'Reunião semanal (nova pauta)') + ['startAt' => "{$third['dueDate']}T14:00:00.000Z", 'endAt' => "{$third['dueDate']}T15:30:00.000Z"]);
        $u->assertOk();
        $this->assertNotSame($r->json('titleItemId'), $u->json('titleItemId'));
        $s2 = $series();
        foreach (array_slice($s2, 0, 2) as $item) {
            $this->assertSame('Reunião semanal', $item['title']);
        }
        foreach (array_slice($s2, 2) as $item) {
            $this->assertSame('Reunião semanal (nova pauta)', $item['title']);
        }
        $this->assertSame('14:00', substr($s2[5]['startAt'], 11, 5));
        $this->assertSame('15:30', substr($s2[5]['endAt'], 11, 5));
        // excluir "esta e as próximas" a partir da 5ª
        $c->del("/activities/{$s2[4]['id']}?scope=following")->assertOk()->assertJsonPath('deleted', 2);
        // o cron não recria ocorrências excluídas
        $this->jobs()->runNow('activities.recurrence', ['tenantId' => $tenant->id]);
        $this->assertCount(4, $series());
    }

    public function test_comentario_com_mencao_gera_alerta_e_aparece_nos_recentes(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $other, 'user' => $otherUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $t = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Peticionar') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id])->json('id');
        $comment = $c->post("/activities/$t/comments", ['text' => 'Pode revisar?', 'mentions' => [$otherUser->id]]);
        $comment->assertStatus(201);
        $this->assertSame([$otherUser->id], $comment->json('mentions'));
        $alerts = $other->get('/alerts')->json('items');
        $this->assertNotEmpty(array_filter($alerts, static fn ($a) => str_contains($a['title'], 'mencionou você') && str_contains($a['link'], $t)));
        $recent = $other->get('/comments/recent')->json();
        $this->assertSame($t, $recent[0]['activityId']);
        $this->assertTrue($recent[0]['mentioned']);
        $this->assertCount(1, $c->get("/activities/$t/comments")->json());
    }

    /** §10.7: registro não tem categoria de aviso; o comentário com menção respondia 500 depois de já ter gravado o comentário. */
    public function test_comentario_em_registro_avisa_mencionado_e_responsavel_uma_vez(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $mentioned, 'user' => $mentionedUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['client' => $responsible, 'user' => $responsibleUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($tenant->id, $user->id);
        $record = $c->post('/activities/records', ['matterId' => $matter->id, 'contentHtml' => '<p>Cliente ligou.</p>', 'date' => '2026-11-03', 'responsibleId' => $responsibleUser->id])->assertStatus(201)->json('id');

        $comment = $c->post("/activities/$record/comments", ['text' => 'Veja o registro', 'mentions' => [$mentionedUser->id]]);
        $comment->assertStatus(201);
        $this->assertSame([$mentionedUser->id], $comment->json('mentions'));
        $this->assertCount(1, $c->get("/activities/$record/comments")->json());
        $toMentioned = collect($mentioned->get('/alerts')->json('items'))->filter(static fn ($a) => str_contains($a['link'], $record));
        $toResponsible = collect($responsible->get('/alerts')->json('items'))->filter(static fn ($a) => str_contains($a['link'], $record));
        $this->assertSame([['TASK', 'mencionou você em um comentário']], $toMentioned->map(static fn ($a) => [$a['category'], mb_substr($a['title'], -31)])->values()->all());
        $this->assertSame(['TASK'], $toResponsible->pluck('category')->values()->all());
        $this->assertStringStartsWith('Novo comentário em', $toResponsible->first()['title']);
    }

    /** Comentário e avisos no mesmo commit: falha ao avisar não deixa comentário órfão para ser repetido. */
    public function test_falha_ao_avisar_nao_grava_o_comentario(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $otherUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $t = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Peticionar') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id])->json('id');
        Db::app()->beforeExecuting(static function (string $query) {
            if (str_starts_with($query, 'insert into "Alert"')) {
                throw new \RuntimeException('falha injetada ao avisar');
            }
        });
        $c->post("/activities/$t/comments", ['text' => 'Não deve ficar', 'mentions' => [$otherUser->id]])->assertStatus(500);
        $this->assertSame(0, Comment::admin()->where('activityId', $t)->where('kind', 'MANUAL')->count());
    }

    /** §10.7: sem coluna informada, a atividade entra em "A Fazer" do quadro padrão; `null` explícito continua sem coluna. */
    public function test_criacao_sem_coluna_entra_em_a_fazer_e_null_explicito_fica_fora_do_kanban(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $board = KanbanBoard::admin()->create(['tenantId' => $tenant->id, 'name' => 'Kanban Padrão', 'isDefault' => true]);
        $todo = KanbanColumn::admin()->create(['tenantId' => $tenant->id, 'boardId' => $board->id, 'name' => 'A Fazer', 'position' => 1]);
        KanbanColumn::admin()->create(['tenantId' => $tenant->id, 'boardId' => $board->id, 'name' => 'Concluído', 'position' => 2, 'mapsToStatus' => 'DONE']);
        $body = $this->catalogTitle($c, 'TASK', 'Peticionar') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id];

        $first = $c->post('/activities', $body)->assertStatus(201);
        $this->assertSame([$board->id, $todo->id, 'OPEN'], [$first->json('kanbanBoardId'), $first->json('kanbanColumnId'), $first->json('status')]);
        $second = $c->post('/activities', $body)->assertStatus(201);
        $this->assertSame($todo->id, $second->json('kanbanColumnId'));
        $positions = Activity::admin()->whereIn('id', [$first->json('id'), $second->json('id')])->orderBy('kanbanPosition')->pluck('id')->all();
        $this->assertSame([$first->json('id'), $second->json('id')], $positions, 'a segunda entra depois da primeira');

        $none = $c->post('/activities', $body + ['kanbanColumnId' => null])->assertStatus(201);
        $this->assertSame([null, null], [$none->json('kanbanBoardId'), $none->json('kanbanColumnId')]);
    }

    public function test_delegar_e_envolver_pessoas_geram_alertas(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $a, 'user' => $aUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['client' => $b, 'user' => $bUser] = $this->addMember($tenant->id, 'SUPERVISED_LAWYER');
        $e = $c->post('/activities', $this->catalogTitle($c, 'EVENT', 'Reunião com cliente') + ['startAt' => '2026-12-01T13:00:00Z', 'endAt' => '2026-12-01T14:00:00Z', 'responsibleId' => $aUser->id, 'participantIds' => [$bUser->id]]);
        $this->assertSame([$bUser->id], $e->json('participantIds'));
        $this->assertGreaterThanOrEqual(1, $a->get('/alerts/counts')->json('byCategory.CALENDAR'));
        $this->assertSame('Você foi envolvido em uma atividade', $b->get('/alerts')->json('items.0.title'));
    }

    public function test_tarefas_atrasadas_seguem_a_propria_preferencia_e_o_email_e_opcional(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $jobs = $this->jobs();
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Atrasada') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id, 'dueDate' => $this->addDays($this->spToday(), -2)])->assertStatus(201);
        $alerts = static fn () => Alert::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->where('title', 'Tarefas atrasadas')->count();
        $mails = static fn () => OutboundMessage::admin()->where('tenantId', $tenant->id)->where('to', $user->email)->where('template', 'alert.task')->count();
        $sent = $mails();
        // Desligar "Tarefas delegadas" não cala o resumo diário, e o e-mail dele só sai para quem escolhe.
        $c->put('/me/preferences', ['notificationPrefs' => ['inApp' => ['tasks' => false]]])->assertOk();
        $jobs->runNow('activities.overdue', ['tenantId' => $tenant->id]);
        $this->assertSame([1, $sent], [$alerts(), $mails()]);
        $c->put('/me/preferences', ['notificationPrefs' => ['email' => ['overdueTasks' => true]]])->assertOk();
        $jobs->runNow('activities.overdue', ['tenantId' => $tenant->id]);
        $this->assertSame([2, $sent + 1], [$alerts(), $mails()]);
        // "Não receber nem por email nem na área de notificações".
        $c->put('/me/preferences', ['notificationPrefs' => ['inApp' => ['overdueTasks' => false], 'email' => ['overdueTasks' => false]]])->assertOk();
        $jobs->runNow('activities.overdue', ['tenantId' => $tenant->id]);
        $this->assertSame([2, $sent + 1], [$alerts(), $mails()]);
    }

    public function test_crons_atrasadas_alertas_com_relogio_simulado_e_purga(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $jobs = $this->jobs();
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Atrasada') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id, 'dueDate' => $this->addDays($this->spToday(), -2)])->assertStatus(201);
        $this->assertSame(1, $jobs->runNow('activities.overdue', ['tenantId' => $tenant->id])['notified']);
        $this->assertNotEmpty(array_filter($c->get('/alerts?category=TASK')->json('items'), static fn ($a) => $a['title'] === 'Tarefas atrasadas'));

        $due = $this->addDays($this->spToday(), 5);
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Recurso') + ['dueDate' => $due, 'responsibleId' => $user->id, 'alertAmount' => 2, 'alertUnit' => 'DAYS'])->json('id');
        $iso = static fn (string $date) => "{$date}T12:00:00.000Z";
        $this->assertSame(0, $jobs->runNow('activities.alerts', ['tenantId' => $tenant->id, 'now' => $iso($this->addDays($due, -3))])['sent']);
        $this->assertSame(1, $jobs->runNow('activities.alerts', ['tenantId' => $tenant->id, 'now' => $iso($this->addDays($due, -2))])['sent']);
        $this->assertSame(0, $jobs->runNow('activities.alerts', ['tenantId' => $tenant->id, 'now' => $iso($this->addDays($due, -1))])['sent']);
        $this->assertNotEmpty(array_filter($c->get('/alerts?important=true')->json('items'), static fn ($a) => str_contains($a['link'], $d)));

        $c->del("/activities/$d");
        Activity::admin()->where('id', $d)->update(['deletedAt' => Carbon::now()->subDays(31)]);
        $this->assertSame(1, $jobs->runNow('activities.trash.purge', ['tenantId' => $tenant->id])['purged']);
        $this->assertSame(0, Activity::admin()->where('id', $d)->count());
    }

    public function test_compute_alert_at_antecede_o_inicio_ou_as_8h_da_data(): void
    {
        $at = ActivityUtils::computeAlertAt(['startAt' => Carbon::parse('2026-11-12T15:00:00Z'), 'alertAmount' => 2, 'alertUnit' => 'HOURS']);
        $this->assertTrue($at->equalTo(Carbon::parse('2026-11-12T13:00:00Z')));
        $at = ActivityUtils::computeAlertAt(['dueDate' => Carbon::parse('2026-11-12T00:00:00Z'), 'alertAmount' => 2, 'alertUnit' => 'DAYS']);
        $this->assertTrue($at->equalTo(Carbon::parse('2026-11-10T11:00:00Z')));
        $this->assertNull(ActivityUtils::computeAlertAt(['startAt' => Carbon::now(), 'alertAmount' => null]));
        $this->assertNull(ActivityUtils::computeAlertAt(['alertAmount' => 1, 'alertUnit' => 'DAYS']));
    }

    public function test_alertas_reconcilia_alert_at_e_tira_do_indice_evento_ja_passado(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $now = '2026-11-10T12:00:00.000Z';
        $base = ['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo', 'responsibleId' => $user->id, 'createdById' => $user->id, 'alertAmount' => 2, 'alertUnit' => 'DAYS'];
        $without = Activity::admin()->create($base + ['dueDate' => Carbon::parse('2026-11-12T00:00:00Z')]);
        $past = Activity::admin()->create($base + ['dueDate' => Carbon::parse('2026-11-01T00:00:00Z'), 'alertAt' => Carbon::parse('2026-10-30T11:00:00Z')]);
        $result = $this->jobs()->runNow('activities.alerts', ['tenantId' => $tenant->id, 'now' => $now]);
        $this->assertSame(['sent' => 1, 'failed' => 0], $result);
        $without->refresh();
        $this->assertSame('2026-11-10T11:00:00.000Z', $without->toArray()['alertAt']);
        $this->assertNotNull($without->alertSentAt);
        $past->refresh();
        $this->assertNull($past->alertAt);
        $this->assertNull($past->alertSentAt);
    }

    public function test_grava_e_recalcula_alert_at_na_edicao_liberando_novo_aviso(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $due = $this->addDays($this->spToday(), 10);
        $id = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Recurso') + ['dueDate' => $due, 'responsibleId' => $user->id, 'alertAmount' => 2, 'alertUnit' => 'DAYS'])->json('id');
        $created = Activity::admin()->findOrFail($id);
        $this->assertSame($this->addDays($due, -2).'T11:00:00.000Z', $created->toArray()['alertAt']);
        Activity::admin()->where('id', $id)->update(['alertSentAt' => Carbon::now()]);
        $moved = $this->addDays($due, 5);
        $c->put("/activities/$id", ['dueDate' => $moved, 'version' => $created->version])->assertStatus(200);
        $updated = Activity::admin()->findOrFail($id);
        $this->assertSame($this->addDays($moved, -2).'T11:00:00.000Z', $updated->toArray()['alertAt']);
        $this->assertNull($updated->alertSentAt);
    }

    public function test_alerta_vencido_sai_mesmo_com_milhares_de_alertas_futuros_e_a_reexecucao_nao_repete(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $base = ['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo', 'status' => 'OPEN', 'responsibleId' => $user->id, 'createdById' => $user->id, 'alertAmount' => 1, 'alertUnit' => 'DAYS'];
        $day = fn (int $days) => Carbon::parse($this->addDays($this->spToday(), $days).'T00:00:00.000Z');
        $far = $day(200);
        Activity::insertRows(array_fill(0, 5001, $base + ['dueDate' => $far, 'alertAt' => $far->copy()->subDay()]), 'admin');
        $target = Activity::admin()->create($base + ['dueDate' => $day(1), 'alertAt' => Carbon::now()->subMinute()]);
        $jobs = app(ActivityJobsService::class);
        $this->assertSame(['sent' => 1, 'failed' => 0], $jobs->internalAlerts(Carbon::now(), $tenant->id));
        $this->assertNotNull(Activity::admin()->findOrFail($target->id)->alertSentAt);
        $this->assertSame(1, Alert::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->count());
        $this->assertSame(['sent' => 0, 'failed' => 0], $jobs->internalAlerts(Carbon::now(), $tenant->id));
    }

    public function test_informa_o_total_real_e_o_truncamento_da_agenda_com_mais_de_3000_registros(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $rows = array_map(static fn (int $index) => ['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => "Agenda limitada $index", 'dueDate' => Carbon::parse('2026-10-28T00:00:00Z'), 'createdById' => $user->id, 'responsibleId' => $user->id], range(0, 3000));
        Activity::insertRows($rows, 'admin');
        $r = $c->get('/activities?view=calendar&from=2026-10-28&to=2026-10-28');
        $r->assertOk();
        $this->assertCount(3000, $r->json('items'));
        $this->assertSame(3001, $r->json('total'));
        $this->assertTrue($r->json('truncated'));
    }

    public function test_resumo_diario_usa_outbox_com_chave_por_dia_escritorio_e_pessoa(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->userPreferences($user->id, ['dailyDigest' => 'ALL_DAYS']);
        Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo', 'responsibleId' => $user->id, 'createdById' => $user->id, 'dueDate' => Carbon::parse('2026-11-10T00:00:00Z')]);
        $data = ['tenantId' => $tenant->id, 'now' => '2026-11-10T12:00:00.000Z'];
        $this->assertSame(['sent' => 1, 'failed' => 0], $this->jobs()->runNow('alerts.dailyDigest', $data));
        // Reexecução reencontra a mesma linha da outbox.
        $this->jobs()->runNow('alerts.dailyDigest', $data);
        $rows = OutboundMessage::admin()->where('to', $user->email)->where('template', 'alerts.dailyDigest')->get();
        $this->assertCount(1, $rows);
        $this->assertSame('Sua agenda de 10/11/2026 — Orvya', $rows[0]->subject);
    }

    public function test_listas_de_tarefas_crud_reordenacao_e_lista_padrao_protegida(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $default = $this->defaultList($c);
        $c->del("/task-lists/$default")->assertStatus(422)->assertJsonPath('error.code', 'DEFAULT_LIST');
        $a = $c->post('/task-lists', ['name' => 'Trabalhista']);
        $b = $c->post('/task-lists', ['name' => 'Cível']);
        $a->assertStatus(201);
        $re = $c->patch('/task-lists/reorder', ['ids' => [$b->json('id'), $a->json('id')]]);
        $re->assertOk();
        $names = array_column(array_values(array_filter($re->json(), static fn ($l) => ! $l['isDefault'])), 'name');
        $this->assertSame(['Cível', 'Trabalhista'], $names);
        $this->assertSame('Trabalhista 2', $c->put('/task-lists/'.$a->json('id'), ['name' => 'Trabalhista 2'])->json('name'));
        $c->del('/task-lists/'.$a->json('id'))->assertStatus(204);
        $this->assertSame(0, $c->get('/task-lists')->json('0.openCount'));
    }

    // ---------------- Equipe responsável ----------------

    /** @return array<string, mixed> */
    private function teamSetup(): array
    {
        $owner = $this->createTenantWithOwner();
        $a = $this->addMember($owner['tenant']->id, 'COLLABORATOR');
        $b = $this->addMember($owner['tenant']->id, 'COLLABORATOR');
        $team = $this->makeTeam($owner['tenant']->id, 'Contencioso', [$a['user']->id, $b['user']->id]);

        return ['owner' => $owner, 'a' => $a, 'b' => $b, 'teamId' => $team->id, 'taskListId' => $this->defaultList($owner['client'])];
    }

    public function test_equipe_responsavel_membros_veem_concluem_e_recebem_alerta(): void
    {
        ['owner' => $owner, 'a' => $a, 'b' => $b, 'teamId' => $teamId, 'taskListId' => $taskListId] = $this->teamSetup();
        $c = $owner['client']->post('/activities', $this->catalogTitle($owner['client'], 'TASK', 'Revisar petições') + ['taskListId' => $taskListId, 'responsibleTeamId' => $teamId]);
        $c->assertStatus(201);
        $this->assertNull($c->json('responsibleId'));
        $this->assertSame(['id' => $teamId, 'name' => 'Contencioso'], $c->json('responsibleTeam'));
        $id = $c->json('id');

        $this->assertContains($id, array_column($a['client']->get('/activities?mine=true')->json('items'), 'id'));
        $this->assertContains($id, array_column($owner['client']->get('/activities?responsibleIds='.$b['user']->id)->json('items'), 'id'));
        $this->assertSame([$id], array_column($owner['client']->get("/activities?responsibleTeamIds=$teamId")->json('items'), 'id'));
        foreach ([$a, $b] as $member) {
            $alerts = $member['client']->get('/alerts?category=TASK')->json('items');
            $this->assertNotEmpty(array_filter($alerts, static fn ($x) => $x['title'] === 'Tarefa atribuída à sua equipe'));
        }
        $this->assertTrue($b['client']->get("/activities/$id")->json('permissions.canComplete'));
        $this->assertLessThan(300, $b['client']->post("/activities/$id/complete", new \stdClass)->getStatusCode());
    }

    public function test_valida_usuario_ou_equipe_e_recusa_equipe_sem_membros(): void
    {
        ['owner' => $owner, 'teamId' => $teamId, 'taskListId' => $taskListId] = $this->teamSetup();
        $base = $this->catalogTitle($owner['client'], 'TASK', 'X') + ['taskListId' => $taskListId];
        $neither = $owner['client']->post('/activities', $base);
        $neither->assertStatus(422);
        $this->assertContains('responsibleId', array_column($neither->json('error.details.fieldErrors'), 'path'));
        $owner['client']->post('/activities', $base + ['responsibleId' => $owner['user']->id, 'responsibleTeamId' => $teamId])->assertStatus(422);
        // A tela de equipes exige membros; uma equipe pode ficar vazia quando seus membros saem do escritório.
        $empty = Team::admin()->create(['tenantId' => $owner['tenant']->id, 'name' => 'Vazia']);
        $r = $owner['client']->post('/activities', $base + ['responsibleTeamId' => $empty->id]);
        $r->assertStatus(422);
        $this->assertSame(['path' => 'responsibleId', 'message' => 'A equipe não tem membros.'], $r->json('error.details.fieldErrors.0'));
    }

    public function test_trocar_equipe_por_usuario_limpa_a_equipe_e_registra_no_historico(): void
    {
        ['owner' => $owner, 'teamId' => $teamId, 'taskListId' => $taskListId] = $this->teamSetup();
        $id = $owner['client']->post('/activities', $this->catalogTitle($owner['client'], 'TASK', 'Delegar') + ['taskListId' => $taskListId, 'responsibleTeamId' => $teamId])->json('id');
        $u = $owner['client']->put("/activities/$id", ['responsibleId' => $owner['user']->id]);
        $u->assertOk();
        $this->assertSame($owner['user']->id, $u->json('responsibleId'));
        $this->assertNull($u->json('responsibleTeamId'));
        $back = $owner['client']->patch("/activities/$id/quick", ['responsibleTeamId' => $teamId]);
        $this->assertLessThan(300, $back->getStatusCode());
        $this->assertNull($back->json('responsibleId'));
        $hist = $owner['client']->get("/activities/$id/history")->json();
        $this->assertNotEmpty(array_filter($hist, static fn ($h) => preg_match('/alterou o responsável de "equipe Contencioso" para/', $h['text'])));
    }

    // ---------------- Registros ----------------

    public function test_nao_exclui_equipe_com_atividades_em_aberto_e_as_demais_passam_para_quem_criou(): void
    {
        ['owner' => $owner, 'teamId' => $teamId, 'taskListId' => $taskListId] = $this->teamSetup();
        $id = $owner['client']->post('/activities', $this->catalogTitle($owner['client'], 'TASK', 'Pendente') + ['taskListId' => $taskListId, 'responsibleTeamId' => $teamId])->json('id');
        $owner['client']->del("/office/teams/$teamId")->assertStatus(422)->assertJsonPath('error.code', 'TEAM_HAS_OPEN_ACTIVITIES');
        $owner['client']->post("/activities/$id/complete", new \stdClass)->assertOk();
        $owner['client']->del("/office/teams/$teamId")->assertStatus(204);
        $row = Activity::admin()->findOrFail($id);
        $this->assertSame([$owner['user']->id, null], [$row->responsibleId, $row->responsibleTeamId]);
    }

    public function test_sugestoes_de_responsavel_trazem_equipes(): void
    {
        ['owner' => $owner, 'teamId' => $teamId] = $this->teamSetup();
        $found = $owner['client']->get('/suggest?type=responsible&q=Conten')->json();
        $this->assertCount(1, $found);
        $this->assertSame([$teamId, 'Contencioso', 'TEAM'], [$found[0]['id'], $found[0]['label'], $found[0]['kind']]);
    }

    public function test_registro_cria_como_andamento_manual_e_fica_so_na_aba_do_processo(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id);
        $r = $c->post('/activities/records', ['matterId' => $matter->id, 'contentHtml' => '<p>Cliente ligou &amp; pediu <strong>cópia</strong> da inicial.</p><p>Enviada por e-mail.</p><script>alert(1)</script>', 'date' => '2026-11-03', 'time' => '14:30']);
        $r->assertStatus(201);
        foreach (['type' => 'RECORD', 'status' => 'OPEN', 'matterId' => $matter->id, 'responsibleId' => $user->id, 'createdById' => $user->id, 'allDay' => false, 'dueDate' => null, 'kanbanColumnId' => null, 'overdue' => false] as $key => $value) {
            $this->assertSame($value, $r->json($key), $key);
        }
        $this->assertSame('Cliente ligou & pediu cópia da inicial. Enviada por e-mail.', $r->json('title'));
        $this->assertStringNotContainsString('<script>', $r->json('description'));
        $this->assertSame('2026-11-03T17:30:00.000Z', $r->json('startAt'));
        $this->assertNotEmpty($r->json('createdAt'));
        $this->assertSame(['canEdit' => true, 'canDelete' => true, 'canComplete' => false], $r->json('permissions'));
        $id = $r->json('id');

        $this->assertContains($id, array_column($c->get("/activities?matterId={$matter->id}")->json('items'), 'id'));
        $this->assertSame([$id], array_column($c->get("/activities?matterId={$matter->id}&types=RECORD")->json('items'), 'id'));
        $this->assertNotContains($id, array_column($c->get('/activities?status=ALL&view=calendar')->json('items'), 'id'));
        $this->assertNotContains($id, array_column($c->get('/activities?mine=true')->json('items'), 'id'));
        $this->assertSame(['today' => 0, 'overdue' => 0, 'next7Days' => 0], $c->get('/workspace/summary')->json('commitments'));
    }

    public function test_registro_nao_se_conclui_e_edita_pelo_proprio_formulario(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id);
        $rec = $c->post('/activities/records', ['matterId' => $matter->id, 'contentHtml' => '<p>Primeira versão</p>', 'date' => '2026-11-03'])->json();
        $this->assertTrue($rec['allDay']);
        $id = $rec['id'];
        $c->post("/activities/$id/complete", new \stdClass)->assertStatus(403);
        $c->post("/activities/$id/cancel")->assertStatus(403);
        foreach ([
            $c->patch("/activities/$id/quick", ['priority' => 3]),
            $c->post("/activities/$id/reschedule", ['preset' => 'TOMORROW']),
            $c->put("/activities/$id", ['title' => 'Outro']),
            $c->post("/activities/$id/checklists", ['title' => 'Itens', 'items' => []]),
        ] as $resp) {
            $resp->assertStatus(422);
            $this->assertSame('RECORD_READONLY', $resp->json('error.code'));
        }
        // O fluxo genérico não cria registros.
        $c->post('/activities', ['type' => 'RECORD', 'title' => 'x', 'responsibleId' => $user->id])->assertStatus(422);

        $u = $c->put("/activities/records/$id", ['matterId' => $matter->id, 'contentHtml' => '<p>Segunda versão</p>', 'date' => '2026-11-02', 'time' => '09:00']);
        $u->assertOk();
        $this->assertSame(['Segunda versão', false, '2026-11-02T12:00:00.000Z', 2], [$u->json('title'), $u->json('allDay'), $u->json('startAt'), $u->json('version')]);

        $empty = $c->put("/activities/records/$id", ['matterId' => $matter->id, 'contentHtml' => '<p> </p>', 'date' => '2026-11-02']);
        $empty->assertStatus(422);
        $this->assertContains('contentHtml', array_column($empty->json('error.details.fieldErrors'), 'path'));

        $task = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Tarefa') + ['responsibleId' => $user->id, 'taskListId' => $this->defaultList($c)])->json('id');
        $c->put("/activities/records/$task", ['matterId' => $matter->id, 'contentHtml' => '<p>x</p>', 'date' => '2026-11-02'])->assertStatus(404);
        $c->del("/activities/$id")->assertStatus(200);
    }

    public function test_colaborador_cria_registro_e_so_quem_criou_edita(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id);
        ['client' => $col, 'user' => $colUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $own = $col->post('/activities/records', ['matterId' => $matter->id, 'contentHtml' => '<p>Registro do colaborador</p>', 'date' => '2026-11-03']);
        $own->assertStatus(201);
        $this->assertSame($colUser->id, $own->json('createdById'));
        $col->put('/activities/records/'.$own->json('id'), ['matterId' => $matter->id, 'contentHtml' => '<p>Corrigido</p>', 'date' => '2026-11-03'])->assertStatus(200);
        $other = $c->post('/activities/records', ['matterId' => $matter->id, 'contentHtml' => '<p>Do titular</p>', 'date' => '2026-11-03', 'responsibleId' => $colUser->id])->json('id');
        $col->put("/activities/records/$other", ['matterId' => $matter->id, 'contentHtml' => '<p>x</p>', 'date' => '2026-11-03'])->assertStatus(403);
        $col->del("/activities/$other")->assertStatus(403);
    }

    // ---------------- Títulos tabelados ----------------

    /** @return array<string, array{0: string}> */
    public static function titleTypes(): array
    {
        return ['TASK' => ['TASK'], 'EVENT' => ['EVENT'], 'DEADLINE' => ['DEADLINE'], 'HEARING' => ['HEARING']];
    }

    #[DataProvider('titleTypes')]
    public function test_observacao_padrao_copiada_na_criacao_e_preservada(string $type): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $item = $c->post("/activity-title-items/$type", ['name' => 'Atividade com orientação', 'defaultDescription' => "Primeira linha\nSegunda linha"]);
        $item->assertStatus(201);
        $matter = $this->newMatter($tenant->id, $user->id, ['type' => 'CASE', 'title' => 'Processo da observação']);
        $body = ['type' => $type, 'title' => $item->json('name'), 'titleItemId' => $item->json('id'), 'responsibleId' => $user->id, 'dueDate' => '2026-12-01', 'startAt' => '2026-12-01T12:00:00Z', 'endAt' => '2026-12-01T13:00:00Z', 'taskListId' => $this->defaultList($c), 'matterId' => $matter->id];
        $created = $c->post('/activities', $body);
        $created->assertStatus(201);
        $this->assertSame("Primeira linha\nSegunda linha", $created->json('description'));
        $this->assertSame('Observação editada', $c->post('/activities', $body + ['description' => 'Observação editada'])->json('description'));
        $this->assertNull($c->post('/activities', $body + ['description' => null])->json('description'));
        $c->put("/activity-title-items/$type/".$item->json('id'), ['name' => $item->json('name'), 'defaultDescription' => 'Nova orientação']);
        $this->assertSame("Primeira linha\nSegunda linha", $c->get('/activities/'.$created->json('id'))->json('description'));
        $this->assertSame('Nova orientação', $c->post('/activities', $body)->json('description'));
        $this->assertSame('Histórico editado', $c->put('/activities/'.$created->json('id'), ['description' => 'Histórico editado'])->json('description'));
        $c->put("/activity-title-items/$type/".$item->json('id'), ['name' => $item->json('name'), 'defaultDescription' => str_repeat('a', 10001)])->assertStatus(422);
    }

    public function test_titulos_comecam_vazios_separam_tipos_e_rejeitam_duplicados(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        foreach (['TASK', 'EVENT', 'DEADLINE', 'HEARING'] as $type) {
            $this->assertSame([], $c->get("/activity-title-items/$type")->json());
        }
        $item = $c->post('/activity-title-items/EVENT', ['name' => '  Reunião  ']);
        $item->assertStatus(201);
        $this->assertSame('Reunião', $item->json('name'));
        $c->post('/activity-title-items/EVENT', ['name' => 'reunião'])->assertStatus(422);
        $c->post('/activity-title-items/DEADLINE', ['name' => 'Reunião'])->assertStatus(201);
        $this->assertSame([], $c->get('/activity-title-items/HEARING')->json());
        $c->post('/activity-title-items/HEARING', ['name' => ' '])->assertStatus(422);
        $c->post('/activity-title-items/TASK', ['name' => 'Tarefa'])->assertStatus(201);
        $this->assertCount(1, $c->get('/activity-title-items/TASK')->json());
        $c->get('/activity-title-items/OUTRO')->assertStatus(422);
    }

    public function test_titulos_restringem_gestao_e_isolam_escritorios_e_tipos(): void
    {
        ['client' => $a, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $b] = $this->createTenantWithOwner();
        ['client' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['client' => $collaborator] = $this->addMember($tenant->id, 'COLLABORATOR');
        $item = $this->catalogTitle($lawyer, 'HEARING', 'Conciliação');
        $id = $item['titleItemId'];
        $this->assertCount(1, $lawyer->get('/activity-title-items/HEARING')->json());
        $lawyer->put("/activity-title-items/HEARING/$id", ['name' => 'Outra'])->assertStatus(403);
        $lawyer->del("/activity-title-items/HEARING/$id")->assertStatus(403);
        $collaborator->post('/activity-title-items/HEARING', ['name' => 'Vedada'])->assertStatus(403);
        $collaborator->post('/activity-title-items/EVENT', ['name' => 'Reunião'])->assertStatus(201);
        $this->assertSame([], $b->get('/activity-title-items/HEARING')->json());
        $b->put("/activity-title-items/HEARING/$id", ['name' => 'Outra'])->assertStatus(404);
        $b->del("/activity-title-items/HEARING/$id")->assertStatus(404);
        $a->put("/activity-title-items/EVENT/$id", ['name' => 'Outra'])->assertStatus(404);
        $a->put("/activity-title-items/HEARING/$id", ['name' => 'Instrução'])->assertStatus(200);
        $a->del("/activity-title-items/HEARING/$id")->assertStatus(204);
    }

    public function test_titulos_exigem_selecao_valida_e_preservam_historico(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        ['client' => $other] = $this->createTenantWithOwner();
        $body = ['type' => 'DEADLINE', 'title' => 'Livre', 'dueDate' => '2026-12-01', 'responsibleId' => $user->id];
        $free = $c->post('/activities', $body);
        $free->assertStatus(422);
        $this->assertSame(['path' => 'titleItemId', 'message' => 'Selecione um título cadastrado.'], $free->json('error.details.fieldErrors.0'));
        $event = $this->catalogTitle($c, 'EVENT', 'Reunião');
        $foreign = $this->catalogTitle($other, 'DEADLINE', 'Outro escritório');
        foreach ([$event['titleItemId'], $foreign['titleItemId'], 'inexistente'] as $titleItemId) {
            $r = $c->post('/activities', ['titleItemId' => $titleItemId] + $body);
            $r->assertStatus(422);
            $this->assertSame('Título não encontrado na tabela deste tipo de atividade.', $r->json('error.details.fieldErrors.0.message'));
        }
        $deadline = $this->catalogTitle($c, 'DEADLINE', 'Contestação');
        $created = $c->post('/activities', ['titleItemId' => $deadline['titleItemId']] + $body);
        $created->assertStatus(201);
        $this->assertSame(['Contestação', $deadline['titleItemId']], [$created->json('title'), $created->json('titleItemId')]);
        $next = $this->catalogTitle($c, 'DEADLINE', 'Recurso');
        $id = $created->json('id');
        $this->assertSame('Recurso', $c->put("/activities/$id", ['titleItemId' => $next['titleItemId']])->json('title'));
        $c->put("/activity-title-items/DEADLINE/{$next['titleItemId']}", ['name' => 'Novo nome']);
        $this->assertSame('Recurso', $c->get("/activities/$id")->json('title'));
        $c->del("/activity-title-items/DEADLINE/{$next['titleItemId']}");
        $historical = $c->get("/activities/$id");
        $this->assertSame(['Recurso', null], [$historical->json('title'), $historical->json('titleItemId')]);
        $c->put("/activities/$id", ['description' => 'Mantém o histórico'])->assertStatus(200);
        $c->put("/activities/$id", ['title' => 'Novo texto livre'])->assertStatus(422);
    }

    public function test_edita_atividades_legadas_e_exige_titulo_cadastrado_nas_tarefas(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $other] = $this->createTenantWithOwner();
        $legacy = Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo antigo', 'responsibleId' => $user->id, 'createdById' => $user->id, 'dueDate' => Carbon::parse('2026-12-01T00:00:00Z')]);
        $c->put("/activities/{$legacy->id}", ['title' => $legacy->title, 'description' => 'Atualizada', 'titleItemId' => null])->assertStatus(200);
        $this->assertSame([], $c->get('/activity-title-items/DEADLINE')->json());
        $body = ['type' => 'TASK', 'title' => 'Texto livre', 'responsibleId' => $user->id, 'taskListId' => $this->defaultList($c)];
        $c->post('/activities', $body)->assertStatus(422);
        $item = $this->catalogTitle($c, 'TASK', 'Revisar documentos');
        $wrongType = $this->catalogTitle($c, 'EVENT', 'Revisar documentos');
        $c->post('/activities', ['titleItemId' => $wrongType['titleItemId']] + $body)->assertStatus(422);
        $foreign = $this->catalogTitle($other, 'TASK', 'Revisar documentos');
        $c->post('/activities', ['titleItemId' => $foreign['titleItemId']] + $body)->assertStatus(422);
        $task = $c->post('/activities', ['titleItemId' => $item['titleItemId'], 'title' => $item['title']] + $body);
        $task->assertStatus(201);
        $this->assertSame([$item['title'], $item['titleItemId']], [$task->json('title'), $task->json('titleItemId')]);
        $c->put('/activities/'.$task->json('id'), ['title' => 'Outro título livre', 'titleItemId' => null])->assertStatus(422);
    }

    // ---------------- Impressão ----------------

    public function test_ficha_de_impressao_com_ficha_cnj_juizo_e_partes(): void
    {
        $activity = ['id' => 'hearing', 'type' => 'HEARING', 'title' => 'Audiência de Conciliação (Pós-Penhora)', 'startAt' => '2026-10-08T19:02:00Z', 'endAt' => '2026-10-08T20:02:00Z', 'dueDate' => '2026-10-08', 'allDay' => false, 'status' => 'OPEN', 'overdue' => false];
        $matter = ['recordNumber' => 1891, 'cnjNumber' => '00067659220268160021', 'courtDivision' => '1º Juizado Especial Cível de Cascavel', 'courtBranch' => '1° JUIZADO ESPECIAL CIVEL DE CASCAVEL', 'courtForum' => null, 'parties' => [
            ['roleId' => 'active', 'contact' => ['name' => 'Toscan Distribuidora Ltda (Cesta Aliança)']],
            ['roleId' => 'active', 'contact' => ['name' => 'Outra autora']],
            ['roleId' => 'passive', 'contact' => ['name' => 'Kaylaine Krone Florentino']],
            ['roleId' => null, 'contact' => ['name' => 'Terceiro interessado']],
        ]];
        $roles = ['active' => 'Autor', 'passive' => 'Réu'];
        $this->assertSame(['kind' => 'record', 'items' => [
            ['Atividade', $activity['title']], ['Data e hora', '08/10/2026, 16:02 - 17:02'],
            ['Processo', 'Ficha 1891 - 0006765-92.2026.8.16.0021'], ['Juízo', '1º Juizado Especial Cível de Cascavel'],
            ['Partes', 'Toscan Distribuidora Ltda (Cesta Aliança), Outra autora x Kaylaine Krone Florentino; Terceiro interessado'],
            ['Responsável', 'Equipe Agenda de Audiências'], ['Situação', 'A concluir'],
        ]], ActivityPrint::activityPrintBlock($activity, $matter, 'Equipe Agenda de Audiências', $roles));

        $allDay = ActivityPrint::activityPrintBlock(array_merge($activity, ['allDay' => true, 'startAt' => '2026-10-08T03:00:00Z', 'endAt' => '2026-10-09T03:00:00Z']), null, '', $roles);
        $this->assertContains(['Data e hora', '08/10/2026 - 09/10/2026 (dia inteiro)'], $allDay['items']);
        $twoDays = ActivityPrint::activityPrintBlock(array_merge($activity, ['startAt' => '2026-10-08T23:00:00Z', 'endAt' => '2026-10-09T04:00:00Z']), null, '', $roles);
        $this->assertContains(['Data e hora', '08/10/2026, 20:00 - 09/10/2026, 01:00'], $twoDays['items']);

        $task = ActivityPrint::activityPrintBlock(['title' => 'Revisar contrato', 'dueDate' => '2026-10-08', 'status' => 'DONE', 'consultation' => ['subject' => 'Revisão contratual']], null, 'Carla Mendes', $roles);
        foreach ([['Data e hora', '08/10/2026'], ['Atendimento', 'Revisão contratual'], ['Juízo', null], ['Partes', ''], ['Situação', 'Concluída']] as $expected) {
            $this->assertContains($expected, $task['items']);
        }
    }

    public function test_pdf_preserva_filtros_e_busca_detalhes_somente_de_processos_visiveis(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($tenant->id, $user->id, ['title' => 'Título resumido', 'cnjNumber' => '00067659220268160021', 'courtDivision' => '1º Juizado Especial Cível de Cascavel']);
        $private = $this->newMatter($tenant->id, $user->id, ['visibility' => 'PRIVATE']);
        $base = ['tenantId' => $tenant->id, 'type' => 'HEARING', 'startAt' => Carbon::parse('2026-10-08T19:02:00Z'), 'dueDate' => Carbon::parse('2026-10-08T00:00:00Z'), 'responsibleId' => $colleagueUser->id, 'createdById' => $user->id];
        Activity::admin()->create($base + ['title' => 'Conciliação', 'matterId' => $matter->id]);
        Activity::admin()->create($base + ['title' => 'Sigilosa', 'matterId' => $private->id]);
        Activity::admin()->create(['title' => 'Fora do período', 'matterId' => $matter->id, 'startAt' => Carbon::parse('2026-11-08T19:02:00Z'), 'dueDate' => Carbon::parse('2026-11-08T00:00:00Z')] + $base);
        Activity::admin()->create($base + ['title' => 'Já realizada', 'matterId' => $matter->id, 'status' => 'DONE']);
        $colleague->get('/activities/print?from=2026-10-01&to=2026-10-31&types=HEARING&status=OPEN')->assertOk();
        Http::assertSentCount(1);
        Http::assertSent(static function ($request) use ($matter) {
            $items = array_column($request['blocks'][0]['items'], 1, 0);

            return count($request['blocks']) === 1 && $request['subtitle'] === 'Período: 01/10/2026 a 31/10/2026' && $items['Atividade'] === 'Conciliação'
                && $items['Processo'] === 'Ficha '.Matters::formatMatterRecordNumber((int) Matter::admin()->where('id', $matter->id)->value('recordNumber')).' - 0006765-92.2026.8.16.0021'
                && $items['Juízo'] === '1º Juizado Especial Cível de Cascavel';
        });
    }

    /** Sem `Http::fake`: o PDF vem do serviço Node (services/engine). */
    public function test_impressao_gera_pdf_de_verdade_no_servico_de_relatorios(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Peticionar') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id, 'dueDate' => $this->spToday()])->assertStatus(201);
        $pdf = $c->get('/activities/print');
        $pdf->assertOk();
        $this->assertStringContainsString('pdf', $pdf->headers->get('Content-Type'));
        $this->assertStringStartsWith('%PDF-', $pdf->getContent());
        $this->assertGreaterThan(800, strlen($pdf->getContent()));
    }

    public function test_exportacao_xlsx_mantem_as_colunas_e_o_titulo_resumido_do_processo(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id, ['title' => 'Título resumido']);
        Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'HEARING', 'title' => 'Audiência de Conciliação', 'matterId' => $matter->id, 'startAt' => Carbon::parse('2026-10-08T19:02:00Z'), 'dueDate' => Carbon::parse('2026-10-08T00:00:00Z'), 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $records = ReportData::spreadsheetRecords($c->get('/activities/export?from=2026-10-01&to=2026-10-31')->getContent());
        $this->assertCount(1, $records);
        $this->assertSame([
            ['Tipo', 'Audiência'], ['Título', 'Audiência de Conciliação'], ['Início', '08/10/2026, 16:02'], ['Responsável', $user->name], ['Processo', 'Título resumido'], ['Status', 'Atrasada'],
        ], array_values(array_filter($records[0]['items'], static fn (array $item) => $item[0] !== 'Fim')));
    }

    // ---------------- Anexos ----------------

    /** @return array<string, mixed> */
    private function taskWithAttachments(): array
    {
        $owner = $this->createTenantWithOwner();
        $task = $owner['client']->post('/activities', $this->catalogTitle($owner['client'], 'TASK', 'Atividade com anexos') + ['responsibleId' => $owner['user']->id, 'taskListId' => $this->defaultList($owner['client'])]);
        $task->assertStatus(201);

        return $owner + ['activity' => $task->json()];
    }

    /** Armazenamento que anota as escritas e, opcionalmente, falha na enésima. */
    private function spyStorage(?int $failOn = null): StorageService
    {
        $storage = new class(app(SettingsService::class), $failOn) extends StorageService
        {
            /** @var list<string> */
            public array $keys = [];

            public function __construct(SettingsService $settings, private ?int $failOn)
            {
                parent::__construct($settings);
            }

            public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
            {
                $this->keys[] = $key;
                if (count($this->keys) === $this->failOn) {
                    throw new \RuntimeException('Falha simulada no armazenamento');
                }

                return parent::put($key, $body, $contentType, $to);
            }
        };
        $this->app->instance(StorageService::class, $storage);

        return $storage;
    }

    private function assertStorageMissing(string $key): void
    {
        try {
            app(StorageService::class)->get($key);
        } catch (\Throwable) {
            $this->addToAssertionCount(1);

            return;
        }
        $this->fail("O objeto $key deveria ter sido removido do armazenamento.");
    }

    private function storageUsed(string $tenantId): int
    {
        return (int) Tenant::admin()->where('id', $tenantId)->value('storageUsedBytes');
    }

    public function test_anexo_persiste_e_permite_download_somente_por_quem_ve(): void
    {
        ['client' => $c, 'activity' => $activity, 'tenant' => $tenant] = $this->taskWithAttachments();
        $bytes = 'Conteúdo do anexo de atividade.';
        $before = $this->storageUsed($tenant->id);
        $uploaded = $c->upload("/activities/{$activity['id']}/attachments", 'files', $bytes, 'Procuração.txt');
        $uploaded->assertStatus(201);
        $this->assertCount(1, $uploaded->json());
        $this->assertSame('Procuração.txt', $uploaded->json('0.fileName'));
        $this->assertSame(strlen($bytes), $uploaded->json('0.sizeBytes'));
        $this->assertArrayNotHasKey('storageKey', $uploaded->json('0'));
        $file = $uploaded->json('0');
        $detail = $c->get("/activities/{$activity['id']}");
        $this->assertSame($uploaded->json(), $detail->json('attachments'));
        $downloaded = $c->get("/activities/{$activity['id']}/attachments/{$file['id']}");
        $downloaded->assertStatus(200);
        $this->assertStringContainsString(rawurlencode('Procuração.txt'), $downloaded->headers->get('Content-Disposition'));
        $this->assertSame('sandbox', $downloaded->headers->get('Content-Security-Policy'));
        $this->assertSame($bytes, $downloaded->streamedContent());
        $this->assertSame(strlen($bytes), $this->storageUsed($tenant->id) - $before);

        $other = $this->taskWithAttachments();
        $other['client']->get("/activities/{$activity['id']}/attachments/{$file['id']}")->assertStatus(404);
        $other['client']->upload("/activities/{$activity['id']}/attachments", 'files', $bytes, 'invasão.txt')->assertStatus(404);
        $c->get("/activities/{$other['activity']['id']}/attachments/{$file['id']}")->assertStatus(404);
        // RLS também impede a leitura direta do anexo, mesmo sem o filtro de escritório do modelo.
        $this->assertSame(0, Ctx::runAsTenant($other['tenant']->id, static fn () => ActivityAttachment::query()->withoutGlobalScopes()->where('id', $file['id'])->count()));

        $c->del("/activities/{$activity['id']}");
        $c->get("/activities/{$activity['id']}/attachments/{$file['id']}")->assertStatus(404);
        $c->post("/activities/{$activity['id']}/restore");
        $c->get("/activities/{$activity['id']}/attachments/{$file['id']}")->assertStatus(200);
        $c->del("/activities/{$activity['id']}");
        Activity::admin()->where('id', $activity['id'])->update(['deletedAt' => Carbon::now()->subDays(31)]);
        $this->assertSame(1, $this->jobs()->runNow('activities.trash.purge', ['tenantId' => $tenant->id])['purged']);
        $this->assertSame($before, $this->storageUsed($tenant->id));
    }

    public function test_conclui_com_resultado_e_documento_por_quem_so_pode_concluir(): void
    {
        ['client' => $c, 'activity' => $activity, 'tenant' => $tenant] = $this->taskWithAttachments();
        $id = $activity['id'];
        $plain = $c->post("/activities/$id/complete", new \stdClass);
        $plain->assertStatus(200);
        $this->assertSame(['DONE', null], [$plain->json('status'), $plain->json('completionResult')]);
        $c->post("/activities/$id/reopen");
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $c->patch("/activities/$id/quick", ['responsibleId' => $colleagueUser->id]);
        $done = $colleague->upload("/activities/$id/complete", 'files', 'ata', 'Ata.txt', ['result' => '  Audiência redesignada.  ']);
        $done->assertStatus(200);
        $this->assertSame(['DONE', 'Audiência redesignada.'], [$done->json('status'), $done->json('completionResult')]);
        $this->assertSame('Ata.txt', $done->json('attachments.0.fileName'));
        $this->assertStringContainsString('Resultado: Audiência redesignada.', $c->get("/activities/$id/history")->getContent());
        $c->post("/activities/$id/complete", ['result' => str_repeat('x', 5001)])->assertStatus(422);
        $reopened = $c->post("/activities/$id/reopen");
        $this->assertNull($reopened->json('completionResult'));
    }

    public function test_cancela_com_motivo_e_documento(): void
    {
        ['client' => $c, 'activity' => $activity, 'tenant' => $tenant] = $this->taskWithAttachments();
        $id = $activity['id'];
        $plain = $c->post("/activities/$id/cancel");
        $plain->assertStatus(200);
        $this->assertSame(['CANCELED', null], [$plain->json('status'), $plain->json('completionResult')]);
        $c->post("/activities/$id/reopen");
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $c->patch("/activities/$id/quick", ['responsibleId' => $colleagueUser->id]);
        $canceled = $colleague->upload("/activities/$id/cancel", 'files', 'ata', 'Despacho.txt', ['result' => '  Audiência redesignada.  ']);
        $canceled->assertStatus(200);
        $this->assertSame(['CANCELED', 'Audiência redesignada.', null], [$canceled->json('status'), $canceled->json('completionResult'), $canceled->json('completedAt')]);
        $this->assertSame('Despacho.txt', $canceled->json('attachments.0.fileName'));
        $this->assertStringContainsString('Motivo: Audiência redesignada.', $c->get("/activities/$id/history")->getContent());
        $c->post("/activities/$id/cancel", ['result' => str_repeat('x', 5001)])->assertStatus(422);
        $reopened = $c->post("/activities/$id/reopen");
        $this->assertSame(['OPEN', null], [$reopened->json('status'), $reopened->json('completionResult')]);
    }

    public function test_nega_envio_e_exclusao_a_quem_so_pode_concluir(): void
    {
        ['client' => $c, 'activity' => $activity, 'tenant' => $tenant] = $this->taskWithAttachments();
        $id = $activity['id'];
        ['client' => $colleague, 'user' => $colleagueUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $c->patch("/activities/$id/quick", ['responsibleId' => $colleagueUser->id]);
        $detail = $colleague->get("/activities/$id");
        $detail->assertOk();
        $this->assertFalse($detail->json('permissions.canEdit'));
        $this->assertTrue($detail->json('permissions.canComplete'));
        $colleague->upload("/activities/$id/attachments", 'files', 'x', 'anexo.txt')->assertStatus(403);
        $uploaded = $c->upload("/activities/$id/attachments", 'files', 'x', 'anexo.txt');
        $colleague->del("/activities/$id/attachments/".$uploaded->json('0.id'))->assertStatus(403);
    }

    public function test_exclui_anexo_devolve_quota_e_isola_outros_escritorios(): void
    {
        ['client' => $c, 'activity' => $activity, 'tenant' => $tenant] = $this->taskWithAttachments();
        $id = $activity['id'];
        $before = $this->storageUsed($tenant->id);
        $uploaded = $this->uploadMany($c, "/activities/$id/attachments", ['primeiro.txt' => 'primeiro', 'segundo.txt' => 'segundo arquivo']);
        $uploaded->assertStatus(201);
        [$first, $second] = $uploaded->json();
        $key = ActivityAttachment::admin()->findOrFail($first['id'])->storageKey;
        $other = $this->taskWithAttachments();
        $other['client']->del("/activities/$id/attachments/{$first['id']}")->assertStatus(404);
        $c->del("/activities/{$other['activity']['id']}/attachments/{$first['id']}")->assertStatus(404);
        $removed = $c->del("/activities/$id/attachments/{$first['id']}");
        $removed->assertStatus(200);
        $this->assertSame([$second], $removed->json());
        $c->get("/activities/$id/attachments/{$first['id']}")->assertStatus(404);
        $this->assertStorageMissing($key);
        $this->assertSame($second['sizeBytes'], $this->storageUsed($tenant->id) - $before);
        $c->del("/activities/$id/attachments/{$first['id']}")->assertStatus(404);
    }

    public function test_valida_arquivo_antes_de_armazenar_e_nao_limita_o_espaco(): void
    {
        ['client' => $c, 'activity' => $activity, 'tenant' => $tenant] = $this->taskWithAttachments();
        $storage = $this->spyStorage();
        $c->post("/activities/{$activity['id']}/attachments")->assertStatus(422);
        $this->assertSame([], $storage->keys);
        // Armazenamento ilimitado: um limite personalizado antigo, de 1 byte, não recusa o envio.
        Tenant::admin()->where('id', $tenant->id)->update(['customLimits' => json_encode(['storageBytes' => ['value' => 1]])]);
        $before = $this->storageUsed($tenant->id);
        $c->upload("/activities/{$activity['id']}/attachments", 'files', 'sem limite de espaço', 'arquivo.txt')->assertStatus(201);
        $this->assertCount(1, $storage->keys);
        $this->assertSame(strlen('sem limite de espaço'), $this->storageUsed($tenant->id) - $before);
    }

    public function test_reverte_armazenamento_e_quota_quando_uma_parte_do_envio_falha(): void
    {
        ['client' => $c, 'activity' => $activity, 'tenant' => $tenant] = $this->taskWithAttachments();
        $before = $this->storageUsed($tenant->id);
        $storage = $this->spyStorage(2);
        $this->uploadMany($c, "/activities/{$activity['id']}/attachments", ['primeiro.txt' => 'primeiro', 'segundo.txt' => 'segundo'])->assertStatus(500);
        $this->assertSame(0, ActivityAttachment::admin()->where('activityId', $activity['id'])->count());
        $this->assertSame($before, $this->storageUsed($tenant->id));
        $this->assertCount(2, $storage->keys);
        $this->assertStorageMissing($storage->keys[0]);
    }

    public function test_task_title_registra_no_catalogo_sem_duplicar(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $w = $c->post('/workflows', ['title' => 'Modelo', 'steps' => [['title' => '  Protocolar  ', 'days' => 1]]])->json('id');
        $d = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Contestação') + ['dueDate' => '2027-02-10', 'responsibleId' => $user->id])->json('id');
        $c->post("/activities/$d/apply-workflow", ['workflowId' => $w])->assertOk();
        $c->post("/activities/$d/apply-workflow", ['workflowId' => $w])->assertOk();
        $this->assertSame(['Protocolar'], array_column($c->get('/activity-title-items/TASK')->json(), 'name'));
        $this->assertSame(2, Activity::admin()->where('tenantId', $tenant->id)->where('title', 'Protocolar')->whereNotNull('titleItemId')->count());
        $this->assertSame(0, Comment::admin()->where('tenantId', $tenant->id)->where('kind', 'MANUAL')->count());
    }
}
