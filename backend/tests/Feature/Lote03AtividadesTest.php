<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Contact;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\TaskList;
use App\Models\Workflow;
use App\Models\WorkflowStep;
use App\Modules\Reports\ReportData;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\ApiClient;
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

    // ---------------- Planilha e PDF ----------------

    /** @return list<array<string, string>> linhas da planilha, por coluna */
    private static function sheet(ApiClient $c, string $query): array
    {
        return array_map(static fn (array $r) => array_column($r['items'], 1, 0), ReportData::spreadsheetRecords($c->get("/activities/export?$query")->assertOk()->getContent()));
    }

    public function test_planilha_traz_todas_as_atividades_e_o_pdf_diz_a_saida(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        Activity::insertRows(array_map(static fn (int $i) => ['id' => "p-$i-".self::uid(), 'tenantId' => $tenant->id, 'type' => 'TASK', 'title' => "Tarefa $i", 'dueDate' => Carbon::parse('2026-10-28T00:00:00Z'), 'createdById' => $user->id, 'responsibleId' => $user->id], range(1, 3001)), 'admin');
        $rows = self::sheet($c, 'from=2026-10-28&to=2026-10-28');
        $this->assertCount(3001, array_unique(array_column($rows, 'Título')));
        $this->assertStringContainsString('exporte a planilha', $c->get('/activities/print?from=2026-10-28&to=2026-10-28')->assertStatus(422)->json('error.message'));
    }

    public function test_planilha_e_pdf_trazem_quando_quem_e_como_encerrou(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($this->tenantOf($user->id), 'AUTONOMOUS_LAWYER');
        $make = fn (string $title) => $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', $title) + ['dueDate' => '2026-10-28', 'responsibleId' => $ana->id])->assertStatus(201)->json('id');
        [$done, $canceled] = [$make('Contestar'), $make('Recorrer')];
        $make('Em aberto');
        $c->post("/activities/$done/complete", ['result' => 'Protocolo 123'])->assertOk();
        $c->post("/activities/$canceled/cancel", ['result' => 'Acordo'])->assertOk();
        Activity::admin()->whereIn('id', [$done, $canceled])->update(['completedAt' => '2026-10-20 13:05:00']);

        $rows = array_column(self::sheet($c, 'from=2026-10-28&to=2026-10-28&status=ALL'), null, 'Título');
        $this->assertSame(['20/10/2026, 10:05', $user->name, 'Protocolo 123'], [$rows['Contestar']['Encerrada em'], $rows['Contestar']['Encerrada por'], $rows['Contestar']['Resultado ou motivo']]);
        $this->assertSame('Acordo', $rows['Recorrer']['Resultado ou motivo']);
        $this->assertSame('', $rows['Em aberto']['Encerrada em'] ?? '');

        $c->get('/activities/print?from=2026-10-28&to=2026-10-28&status=ALL')->assertOk();
        Http::assertSent(static function ($request) use ($user) {
            $cards = array_column(array_map(static fn (array $b) => array_column($b['items'], 1, 0), $request['blocks']), null, 'Atividade');

            return $cards['Contestar']['Concluída em'] === "20/10/2026, 10:05, por {$user->name}" && $cards['Contestar']['Resultado'] === 'Protocolo 123'
                && isset($cards['Recorrer']['Cancelada em']) && $cards['Recorrer']['Motivo'] === 'Acordo' && ! isset($cards['Em aberto']['Concluída em']);
        });
    }

    private function tenantOf(string $userId): string
    {
        return (string) Membership::admin()->where('userId', $userId)->value('tenantId');
    }

    public function test_planilha_e_pdf_saem_no_fuso_do_perfil_e_dizem_qual(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $base = ['tenantId' => $tenant->id, 'type' => 'EVENT', 'createdById' => $user->id, 'responsibleId' => $user->id];
        Activity::admin()->create($base + ['title' => 'Reunião', 'startAt' => '2026-10-08T19:00:00Z', 'endAt' => '2026-10-08T20:00:00Z', 'dueDate' => '2026-10-08']);
        Activity::admin()->create($base + ['title' => 'Congresso', 'allDay' => true, 'startAt' => '2026-10-08T03:00:00Z', 'endAt' => '2026-10-09T03:00:00Z', 'dueDate' => '2026-10-08']);
        $rows = array_column(self::sheet($c, 'from=2026-10-01&to=2026-10-31'), null, 'Título');
        $this->assertSame(['08/10/2026, 16:00', '08/10/2026, 17:00'], [$rows['Reunião']['Início'], $rows['Reunião']['Fim']]);
        $this->assertSame(['08/10/2026', '09/10/2026'], [$rows['Congresso']['Início'], $rows['Congresso']['Fim']]);

        $c->put('/me/preferences', ['timezone' => 'America/Manaus'])->assertOk();
        $rows = array_column(self::sheet($c, 'from=2026-10-01&to=2026-10-31'), null, 'Título');
        $this->assertSame('08/10/2026, 15:00', $rows['Reunião']['Início (horário de Manaus)']);
        $this->assertSame('08/10/2026', $rows['Congresso']['Início (horário de Manaus)']);
        $c->get('/activities/print?from=2026-10-01&to=2026-10-31')->assertOk();
        Http::assertSent(static function ($request) {
            $cards = array_column(array_map(static fn (array $b) => array_column($b['items'], 1, 0), $request['blocks']), null, 'Atividade');

            return $request['subtitle'] === 'Período: 01/10/2026 a 31/10/2026 · Horário de Manaus' && $cards['Reunião']['Data e hora'] === '08/10/2026, 15:00 - 16:00'
                && $cards['Congresso']['Data e hora'] === '08/10/2026 - 09/10/2026 (dia inteiro)';
        });
    }

    public function test_relatorio_com_todas_as_situacoes_segue_a_ordem_pedida(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        foreach ([['Aberta', 'OPEN', '2026-10-20'], ['Concluída', 'DONE', '2026-10-05'], ['Cancelada', 'CANCELED', '2026-10-10']] as [$title, $status, $due]) {
            Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => $title, 'status' => $status, 'dueDate' => $due, 'createdById' => $user->id, 'responsibleId' => $user->id]);
        }
        $this->assertSame(['Concluída', 'Cancelada', 'Aberta'], array_column(self::sheet($c, 'status=ALL&sort=dueDate:asc'), 'Título'));
        // As listas do Início continuam em blocos por situação.
        $this->assertSame(['Aberta', 'Concluída', 'Cancelada'], array_column($c->get('/activities?status=ALL&sort=dueDate:asc')->json('items'), 'title'));
    }

    public function test_partes_seguem_o_polo_gravado_no_processo(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id);
        foreach ([['Ana', 'PASSIVE'], ['Banco', 'ACTIVE'], ['Perito', 'THIRD']] as [$name, $pole]) {
            $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $user->id]);
            MatterParty::admin()->create(['tenantId' => $tenant->id, 'matterId' => $matter->id, 'contactId' => $contact->id, 'pole' => $pole, 'isClient' => false]);
        }
        $id = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => '2026-10-28', 'responsibleId' => $user->id, 'matterId' => $matter->id])->json('id');
        $this->assertEqualsCanonicalizing(['PASSIVE', 'ACTIVE', 'THIRD'], array_column($c->get("/activities/$id")->json('matter.parties'), 'pole'));
        $c->get('/activities/print')->assertOk();
        Http::assertSent(static fn ($request) => in_array(['Partes', 'Banco x Ana; Perito'], $request['blocks'][0]['items'], true));
    }

    // ---------------- Listas ----------------

    public function test_periodo_acha_evento_de_varios_dias_que_ainda_nao_terminou(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $base = ['tenantId' => $tenant->id, 'type' => 'EVENT', 'createdById' => $user->id, 'responsibleId' => $user->id];
        Activity::admin()->create($base + ['title' => 'Congresso', 'allDay' => true, 'startAt' => '2026-10-08T03:00:00Z', 'endAt' => '2026-10-10T03:00:00Z', 'dueDate' => '2026-10-08']);
        Activity::admin()->create($base + ['title' => 'Plantão', 'startAt' => '2026-10-08T23:00:00Z', 'endAt' => '2026-10-09T03:00:00Z', 'dueDate' => '2026-10-08']);
        $titles = static fn (string $day) => array_column($c->get("/activities?view=calendar&from=$day&to=$day")->json('items'), 'title');
        $this->assertEqualsCanonicalizing(['Congresso', 'Plantão'], $titles('2026-10-08'));
        $this->assertSame(['Congresso'], $titles('2026-10-09'));
        $this->assertSame(['Congresso'], $titles('2026-10-10'));
        $this->assertSame([], $titles('2026-10-11'));
        $this->assertSame([], $titles('2026-10-07'));
    }

    public function test_minhas_nao_traz_a_tarefa_da_fila_que_outra_pessoa_pegou(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $ana, 'user' => $anaUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $team = $this->makeTeam($tenant->id, 'Triagem', [$anaUser->id]);
        $queue = $c->post('/task-lists/queues', ['name' => 'Triagem', 'teamId' => $team->id])->assertSuccessful()->json('id');
        $id = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Responder cliente') + ['taskListId' => $queue, 'responsibleTeamId' => $team->id])->assertStatus(201)->json('id');
        $ana->post("/activities/$id/claim")->assertOk();
        $this->assertSame([], $c->get('/activities?mine=true')->json('items'));
        $this->assertSame([$id], array_column($ana->get('/activities?mine=true')->json('items'), 'id'));
    }

    // ---------------- Edição, versão e conclusão ----------------

    public function test_tarefa_sem_lista_aceita_mudanca_de_outro_campo(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $id = Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => 'Antiga', 'createdById' => $user->id, 'responsibleId' => $user->id])->id;
        $c->post("/activities/$id/reschedule", ['preset' => 'TOMORROW'])->assertOk();
        $c->patch("/activities/$id/quick", ['priority' => 2])->assertOk();
        $c->put("/activities/$id", ['description' => 'Ligar antes.'])->assertOk();
        // O campo alterado continua conferido.
        $c->put("/activities/$id", ['responsibleId' => null])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $c->put("/activities/$id", ['taskListId' => $this->defaultList($c)])->assertOk();
        $c->put("/activities/$id", ['taskListId' => null])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'taskListId');
    }

    public function test_tarefa_levada_para_a_fila_fica_sem_responsavel_e_volta_para_o_dono_da_lista(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $ana, 'user' => $anaUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $team = $this->makeTeam($tenant->id, 'Triagem', [$anaUser->id]);
        $queue = $c->post('/task-lists/queues', ['name' => 'Triagem', 'teamId' => $team->id])->assertSuccessful()->json('id');
        $list = $this->defaultList($c);
        $id = $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Responder') + ['taskListId' => $list, 'responsibleId' => $user->id])->json('id');
        // Como a tela envia: a lista nova com o responsável de antes.
        $r = $c->put("/activities/$id", ['taskListId' => $queue, 'responsibleId' => $user->id])->assertOk();
        $this->assertSame([null, $team->id], [$r->json('responsibleId'), $r->json('responsibleTeamId')]);
        $this->assertSame(1, collect($ana->get('/task-lists')->json())->firstWhere('id', $queue)['unassignedCount']);
        $this->assertSame(1, Alert::admin()->where('userId', $anaUser->id)->count());
        // Fora da fila antes de alguém pegar: é de quem é a lista.
        $r = $c->put("/activities/$id", ['taskListId' => $list, 'responsibleId' => null, 'responsibleTeamId' => $team->id])->assertOk();
        $this->assertSame([$user->id, null], [$r->json('responsibleId'), $r->json('responsibleTeamId')]);
        $c->put("/activities/$id", ['taskListId' => $queue])->assertOk();
        $ana->post("/activities/$id/claim")->assertOk();
    }

    public function test_registro_alterado_por_outra_pessoa_nao_e_sobrescrito(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id);
        $body = static fn (string $text) => ['matterId' => $matter->id, 'contentHtml' => "<p>$text</p>", 'date' => '2026-11-03'];
        $r = $c->post('/activities/records', $body('Cliente ligou.'))->assertStatus(201);
        [$id, $version] = [$r->json('id'), $r->json('version')];
        $c->put("/activities/records/$id", $body('Cliente ligou e pediu cópia.'), ['If-Match' => (string) $version])->assertOk();
        $c->put("/activities/records/$id", $body('Cliente ligou!'), ['If-Match' => (string) $version])->assertStatus(409)->assertJsonPath('error.code', 'VERSION_CONFLICT');
        $this->assertStringContainsString('pediu cópia', Activity::admin()->find($id)->description);
        // Aplicativo antigo, sem a versão.
        $c->put("/activities/records/$id", $body('Cliente ligou de novo.'))->assertOk();
    }

    public function test_segundo_encerramento_com_outro_texto_nao_some_em_silencio(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $ana, 'user' => $anaUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $new = fn () => $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Prazo') + ['dueDate' => $this->spToday(), 'responsibleId' => $anaUser->id])->json('id');
        $id = $new();
        $ana->post("/activities/$id/complete", ['result' => 'Protocolado'])->assertOk();
        $r = $c->post("/activities/$id/complete", ['result' => 'Protocolo 123, falta a guia'])->assertStatus(409)->assertJsonPath('error.code', 'ALREADY_CLOSED');
        $this->assertStringContainsString("{$anaUser->name} já concluiu esta atividade em ", $r->json('error.message'));
        // Repetição do mesmo pedido, ou sem texto, não perde nada.
        $ana->post("/activities/$id/complete", ['result' => 'Protocolado'])->assertOk();
        $c->post("/activities/$id/complete")->assertOk()->assertJsonPath('completionResult', 'Protocolado');
        // Com documentos, nada é anexado quando o encerramento não vale.
        $c->upload("/activities/$id/complete", 'files', 'guia', 'Guia.txt', ['result' => 'Falta a guia'])->assertStatus(409);
        $this->assertSame(0, ActivityAttachment::admin()->where('activityId', $id)->count());
        $id = $new();
        $ana->post("/activities/$id/cancel", ['result' => 'Acordo'])->assertOk();
        $this->assertStringContainsString('já cancelou', $c->post("/activities/$id/cancel", ['result' => 'Desistência'])->assertStatus(409)->json('error.message'));
    }

    public function test_historico_diz_a_unidade_do_aviso_o_dia_inteiro_e_o_fim_da_recorrencia(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $d = $this->addDays($this->spToday(), 10);
        $id = $c->post('/activities', $this->catalogTitle($c, 'EVENT', 'Reunião') + ['startAt' => "{$d}T13:00:00.000Z", 'endAt' => "{$d}T14:00:00.000Z", 'responsibleId' => $user->id, 'alertAmount' => 2, 'alertUnit' => 'DAYS'])->json('id');
        $last = static fn () => Comment::admin()->where('activityId', $id)->orderByDesc('createdAt')->value('text');
        $c->put("/activities/$id", ['alertUnit' => 'HOURS'])->assertOk();
        $this->assertStringContainsString('alterou o alerta de "2 dias" para "2 horas"', $last());
        $c->put("/activities/$id", ['alertAmount' => 1])->assertOk();
        $this->assertStringContainsString('alterou o alerta de "2 horas" para "1 hora"', $last());
        $c->put("/activities/$id", ['allDay' => true])->assertOk();
        $this->assertStringContainsString('alterou “Dia inteiro” de "não" para "sim"', $last());
        $c->put("/activities/$id", ['recurrenceRule' => 'YEARLY', 'recurrenceUntil' => '2030-01-15'])->assertOk();
        $this->assertStringContainsString('alterou o fim da recorrência de "—" para "15/01/2030"', $last());
    }
}
