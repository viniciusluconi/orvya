<?php

namespace Tests\Feature;

use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\CaptainPublicationTriage;
use App\Models\Comment;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\OutboundMessage;
use App\Models\Publication;
use App\Models\Workflow;
use App\Models\WorkflowStep;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Tratamento da publicação: vínculo, atividades e fluxo de trabalho, avisos, exclusão e importação. */
class Lote03TratamentoTest extends TestCase
{
    use ActivitiesHelpers;

    private static function cnj(string $year = '2025'): string
    {
        $n7 = (string) random_int(1000000, 1899999);

        return $n7.Validators::cnjCheckDigits($n7, $year, '8', '26', '0100').$year.'8260100';
    }

    private function publication(string $tenantId, array $extra = []): Publication
    {
        return Publication::admin()->create($extra + ['tenantId' => $tenantId, 'source' => 'IMPORT', 'content' => 'Intimação de teste '.self::uid(), 'publishedAt' => Carbon::parse('2026-10-23T15:00:00Z'), 'status' => 'RECEIVED']);
    }

    /** @param list<array<string, mixed>> $steps */
    private function workflow(string $tenantId, array $steps): Workflow
    {
        $workflow = Workflow::admin()->create(['tenantId' => $tenantId, 'title' => 'Após publicação']);
        foreach ($steps as $i => $step) {
            WorkflowStep::admin()->create($step + ['tenantId' => $tenantId, 'workflowId' => $workflow->id, 'position' => $i + 1, 'type' => 'TASK', 'offsetSign' => 1, 'offsetDays' => 1, 'businessDays' => false, 'baseDate' => 'ACTIVITY_DATE', 'responsibleMode' => 'ACTIVITY_RESPONSIBLE']);
        }

        return $workflow;
    }

    private static function deactivate(string $tenantId, string $userId): void
    {
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->update(['status' => 'INACTIVE']);
    }

    public function test_publicacao_em_processo_que_a_pessoa_nao_ve_nao_e_excluida_nem_trocada_de_processo(): void
    {
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $lawyer, 'user' => $other] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $restricted = $this->newMatter($tenant->id, $user->id, ['visibility' => 'PRIVATE', 'cnjNumber' => $number = self::cnj()]);
        $mine = $this->newMatter($tenant->id, $other->id);
        $owner->post('/publications/import', ['items' => [['publishedAt' => '2026-10-22', 'content' => 'Intimação do processo.', 'cnjNumber' => $number]]])->assertStatus(201);
        $pub = Publication::admin()->where('matterId', $restricted->id)->sole();

        foreach (['exclude' => [], 'link' => ['matterId' => $mine->id], 'assign' => ['matterId' => $mine->id]] as $action => $body) {
            $lawyer->post("/publications/{$pub->id}/$action", $body)->assertStatus(409)->assertJsonPath('error.code', 'PUBLICATION_MATTER_RESTRICTED');
            $now = Publication::admin()->find($pub->id);
            $this->assertSame(['RECEIVED', 'Intimação do processo.', $restricted->id], [$now->status, $now->content, $now->matterId], $action);
            $this->assertSame(1, Movement::admin()->where('matterId', $restricted->id)->where('source', 'PUBLICATION')->count(), $action);
        }

        // Quem vê o processo continua trocando o vínculo e excluindo.
        $owner->post("/publications/{$pub->id}/link", ['matterId' => $mine->id])->assertOk()->assertJsonPath('matterId', $mine->id);
        $lawyer->post("/publications/{$pub->id}/exclude")->assertOk();
    }

    public function test_etapa_do_workflow_nunca_nasce_com_responsavel_que_saiu_ou_que_nao_ve_o_processo(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $bia] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $caio] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $workflow = $this->workflow($tenant->id, [
            ['type' => 'DEADLINE', 'title' => 'Com pessoa fixa', 'responsibleMode' => 'SPECIFIC_USER', 'responsibleUserId' => $ana->id],
            ['type' => 'DEADLINE', 'title' => 'Do responsável'],
        ]);
        self::deactivate($tenant->id, $ana->id);
        $assign = function (Matter $matter) use ($c, $tenant, $workflow) {
            $r = $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'workflowId' => $workflow->id])->assertOk();

            return [array_column($r->json('createdActivities'), 'responsibleId', 'title'), $r->json('reassignedActivities')];
        };

        // Pessoa fixa desativada: a etapa passa ao responsável do processo.
        $this->assertSame([['Com pessoa fixa' => $bia->id, 'Do responsável' => $bia->id], 1], $assign($this->newMatter($tenant->id, $bia->id)));
        // Responsável do processo desativado: fica com quem tratou a publicação.
        $this->assertSame([['Com pessoa fixa' => $me->id, 'Do responsável' => $me->id], 2], $assign($this->newMatter($tenant->id, $ana->id)));
        // Pessoa fixa ativa que não vê o processo restrito não abriria a atividade nem seria avisada.
        WorkflowStep::admin()->where('workflowId', $workflow->id)->where('position', 1)->update(['responsibleUserId' => $caio->id]);
        $this->assertSame([['Com pessoa fixa' => $bia->id, 'Do responsável' => $bia->id], 1], $assign($this->newMatter($tenant->id, $bia->id, ['visibility' => 'PRIVATE', 'createdById' => $me->id])));
    }

    public function test_responsavel_informado_que_nao_ve_o_processo_restrito_e_recusado(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $caio] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $pub = $this->publication($tenant->id);
        $body = static fn (string $matterId) => ['matterId' => $matterId, 'createActivities' => [['type' => 'DEADLINE', 'title' => 'Prazo', 'dueDate' => '2027-02-01', 'responsibleId' => $caio->id]]];
        $c->post("/publications/{$pub->id}/assign", $body($this->newMatter($tenant->id, $me->id, ['visibility' => 'PRIVATE'])->id))->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0', ['path' => 'createActivities', 'message' => 'O responsável escolhido não tem acesso a este processo.']);
        $this->assertSame('RECEIVED', Publication::admin()->find($pub->id)->status);
        $c->post("/publications/{$pub->id}/assign", $body($this->newMatter($tenant->id, $me->id)->id))->assertOk();
    }

    public function test_tarefa_do_workflow_em_processo_de_equipe_nasce_com_lista(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $list = $this->defaultList($c);
        $team = $this->makeTeam($tenant->id, 'Cível', [$ana->id]);
        $matter = $this->newMatter($tenant->id, $me->id, ['responsibleId' => null, 'responsibleTeamId' => $team->id]);
        $workflow = $this->workflow($tenant->id, [['title' => 'Separar documentos']]);
        $id = $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'workflowId' => $workflow->id])->assertOk()->json('createdActivities.0.id');
        $task = Activity::admin()->find($id);
        $this->assertSame([null, $team->id, $list], [$task->responsibleId, $task->responsibleTeamId, $task->taskListId]);
        // Equipe sem ninguém ativo não avisaria pessoa alguma: fica com quem tratou.
        self::deactivate($tenant->id, $ana->id);
        $r = $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'workflowId' => $workflow->id])->assertOk();
        $this->assertSame([$me->id, 1], [$r->json('createdActivities.0.responsibleId'), $r->json('reassignedActivities')]);
    }

    public function test_prazo_criado_para_outra_pessoa_avisa_pela_preferencia_de_prazos_e_por_email(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        // Sem avisos de Publicações: o prazo atribuído a ela não depende dessa preferência.
        $this->userPreferences($ana->id, ['email' => ['deadlines' => true, 'publications' => false], 'inApp' => ['deadlines' => true, 'publications' => false]]);
        $matter = $this->newMatter($tenant->id, $me->id);
        $created = $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'createActivities' => [
            ['type' => 'DEADLINE', 'title' => 'Contestação', 'dueDate' => '2027-02-01', 'responsibleId' => $ana->id],
            ['type' => 'TASK', 'title' => 'Minha tarefa', 'responsibleId' => $me->id],
        ]])->assertOk()->json('createdActivities');
        $alert = Alert::admin()->where('userId', $ana->id)->sole();
        $this->assertSame(['Prazo atribuído a você', 'Prazo: Contestação', 'CALENDAR', $created[0]['id'], "/app/calendar?activity={$created[0]['id']}"], [$alert->title, $alert->body, $alert->category, $alert->activityId, $alert->link]);
        $this->assertSame(1, OutboundMessage::admin()->where('to', $ana->email)->count());
        $this->assertSame(0, Alert::admin()->where('userId', $me->id)->count(), 'quem tratou não é avisado do que fez');
    }

    public function test_atividade_do_workflow_leva_a_prioridade_da_etapa_e_avisa_a_equipe(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $team = $this->makeTeam($tenant->id, 'Cível', [$ana->id, $me->id]);
        $matter = $this->newMatter($tenant->id, $me->id, ['responsibleId' => null, 'responsibleTeamId' => $team->id]);
        $workflow = $this->workflow($tenant->id, [['title' => 'Separar documentos', 'priority' => 2]]);
        $id = $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'workflowId' => $workflow->id])->assertOk()->json('createdActivities.0.id');
        $this->assertSame(2, Activity::admin()->find($id)->priority);
        $this->assertSame(['Tarefa atribuída à sua equipe'], Alert::admin()->where('userId', $ana->id)->where('activityId', $id)->pluck('title')->all());
        $this->assertSame(0, Alert::admin()->where('userId', $me->id)->count());
    }

    public function test_aviso_da_publicacao_atribuida_vai_a_quem_responde_pelo_processo_com_plural_certo(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $ana] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($tenant->id, $ana->id);
        $task = ['type' => 'TASK', 'title' => 'Tarefa', 'responsibleId' => $me->id];
        $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'createActivities' => [$task]])->assertOk();
        $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'createActivities' => [$task, $task]])->assertOk();
        $this->assertEqualsCanonicalizing(['1 atividade criada a partir da publicação.', '2 atividades criadas a partir da publicação.'], Alert::admin()->where('userId', $ana->id)->pluck('body')->all());
    }

    public function test_antecedencia_do_aviso_escolhida_ao_tratar_fica_na_atividade(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $me->id);
        $deadline = ['type' => 'DEADLINE', 'title' => 'Contestação', 'dueDate' => '2027-02-12', 'responsibleId' => $me->id];
        $assign = fn (array $a) => $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $matter->id, 'createActivities' => [$a]]);
        $created = Activity::admin()->find($assign($deadline + ['alertAmount' => 3, 'alertUnit' => 'DAYS'])->assertOk()->json('createdActivities.0.id'));
        // Três dias antes, às 8h de Brasília, como no formulário comum.
        $this->assertSame([3, 'DAYS', '2027-02-09T11:00:00'], [$created->alertAmount, $created->alertUnit, $created->alertAt?->format('Y-m-d\TH:i:s')]);
        $without = Activity::admin()->find($assign($deadline)->assertOk()->json('createdActivities.0.id'));
        $this->assertSame([null, null, null], [$without->alertAmount, $without->alertUnit, $without->alertAt]);
        $assign($deadline + ['alertAmount' => 0, 'alertUnit' => 'DAYS'])->assertStatus(422);
    }

    public function test_etapa_longa_em_dias_uteis_cai_na_mesma_data_da_simulacao(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $workflow = $this->workflow($tenant->id, [['title' => 'Longe', 'offsetDays' => 900, 'businessDays' => true], ['title' => 'Antes', 'offsetSign' => -1, 'offsetDays' => 3, 'businessDays' => true], ['title' => 'Na criação', 'offsetDays' => 5, 'baseDate' => 'CREATION_DATE']]);
        $preview = array_column($c->post("/workflows/{$workflow->id}/preview", ['baseDate' => '2026-10-23'])->assertOk()->json('steps'), 'date');
        $created = $c->post("/publications/{$this->publication($tenant->id)->id}/assign", ['matterId' => $this->newMatter($tenant->id, $me->id)->id, 'workflowId' => $workflow->id])->assertOk()->json('createdActivities');
        $this->assertSame($preview, array_map(static fn (array $a) => substr($a['dueDate'], 0, 10), $created));
    }

    public function test_excluir_publicacao_com_atividades_abertas_avisa_e_so_cancela_a_pedido(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $pub = $this->publication($tenant->id);
        $activity = static fn (Publication $p, string $status = 'OPEN') => Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo', 'status' => $status, 'createdById' => $me->id, 'responsibleId' => $me->id, 'dueDate' => Carbon::parse('2027-01-25'), 'sourcePublicationId' => $p->id]);
        $open = $activity($pub);
        $done = $activity($pub, 'DONE');
        $refused = $c->post("/publications/{$pub->id}/exclude")->assertStatus(409)->assertJsonPath('error.code', 'PUBLICATION_HAS_OPEN_ACTIVITIES');
        $this->assertSame('Esta publicação tem 1 atividade em aberto na agenda. Cancele-a antes de excluir a publicação.', $refused->json('error.message'));
        $this->assertSame(1, $refused->json('error.details.openActivities'));
        $this->assertSame(['RECEIVED', 'OPEN'], [Publication::admin()->find($pub->id)->status, Activity::admin()->find($open->id)->status]);

        $c->post("/publications/{$pub->id}/exclude", ['cancelActivities' => true])->assertOk()->assertExactJson(['id' => $pub->id, 'excluded' => true]);
        $canceled = Activity::admin()->find($open->id);
        $this->assertSame(['CANCELED', 'A publicação de origem não era do escritório.'], [$canceled->status, $canceled->completionResult]);
        $this->assertSame(1, Comment::admin()->where('activityId', $open->id)->where('kind', 'AUTOMATIC')->count());
        $this->assertSame('DONE', Activity::admin()->find($done->id)->status);

        // Manter é escolha de quem exclui.
        $kept = $activity($other = $this->publication($tenant->id));
        $c->post("/publications/{$other->id}/exclude", ['cancelActivities' => false])->assertOk();
        $this->assertSame('OPEN', Activity::admin()->find($kept->id)->status);
    }

    public function test_atividade_aberta_que_a_pessoa_nao_ve_impede_excluir_a_publicacao(): void
    {
        ['client' => $owner, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $lawyer, 'user' => $other] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        // Publicação sem vínculo, com o prazo criado dela em um processo restrito.
        $pub = $this->publication($tenant->id);
        $hidden = Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo reservado', 'status' => 'OPEN', 'createdById' => $me->id, 'responsibleId' => $me->id, 'dueDate' => Carbon::parse('2027-01-25'), 'sourcePublicationId' => $pub->id, 'matterId' => $this->newMatter($tenant->id, $me->id, ['visibility' => 'PRIVATE'])->id]);
        $lawyer->post("/publications/{$pub->id}/exclude")->assertStatus(409);
        // Uma visível junto não muda a resposta nem é cancelada.
        $visible = Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => 'Tarefa', 'status' => 'OPEN', 'createdById' => $other->id, 'responsibleId' => $other->id, 'sourcePublicationId' => $pub->id]);
        foreach ([[], ['cancelActivities' => true], ['cancelActivities' => false]] as $body) {
            $r = $lawyer->post("/publications/{$pub->id}/exclude", $body)->assertStatus(409)->assertJsonPath('error.code', 'PUBLICATION_MATTER_RESTRICTED');
            $this->assertStringNotContainsString('reservado', (string) $r->getContent());
            $now = Publication::admin()->find($pub->id);
            $this->assertSame(['RECEIVED', $pub->content], [$now->status, $now->content]);
            $this->assertSame(['OPEN', 'OPEN'], [Activity::admin()->find($hidden->id)->status, Activity::admin()->find($visible->id)->status]);
        }
        // Quem vê o processo decide.
        $owner->post("/publications/{$pub->id}/exclude", ['cancelActivities' => true])->assertOk();
        $this->assertSame('CANCELED', Activity::admin()->find($hidden->id)->status);
    }

    public function test_quem_nao_pode_cancelar_as_atividades_da_publicacao_sabe_a_quem_pedir(): void
    {
        ['client' => $owner, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $lawyer, 'user' => $other] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['client' => $supervised] = $this->addMember($tenant->id, 'SUPERVISED_LAWYER');
        $pub = $this->publication($tenant->id);
        $activity = static fn (string $userId, Publication $p) => Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo', 'status' => 'OPEN', 'createdById' => $userId, 'responsibleId' => $userId, 'dueDate' => Carbon::parse('2027-01-25'), 'sourcePublicationId' => $p->id]);
        $foreign = $activity($me->id, $pub);
        $refused = function (string $message, int $open, int $blocked, array $clients) use ($pub) {
            foreach ($clients as $client) {
                foreach ([[], ['cancelActivities' => true]] as $body) {
                    $client->post("/publications/{$pub->id}/exclude", $body)->assertStatus(409)->assertJsonPath('error.code', 'PUBLICATION_HAS_OPEN_ACTIVITIES')
                        ->assertJsonPath('error.message', $message)->assertJsonPath('error.details', ['openActivities' => $open, 'blockedActivities' => $blocked]);
                }
            }
        };
        $ask = 'Peça ao responsável ou a um coordenador do escritório para cancelar antes de excluir a publicação.';
        $refused("Esta publicação tem 1 atividade em aberto na agenda, e você não tem permissão para cancelá-la. $ask", 1, 1, [$lawyer, $supervised]);
        // Uma dele e uma de outra pessoa: nenhuma é cancelada pela metade.
        $own = $activity($other->id, $pub);
        $refused("Esta publicação tem 2 atividades em aberto na agenda, e você não tem permissão para cancelar 1 delas. $ask", 2, 1, [$lawyer]);
        $refused("Esta publicação tem 2 atividades em aberto na agenda, e você não tem permissão para cancelá-las. $ask", 2, 2, [$supervised]);
        $this->assertSame(['OPEN', 'OPEN'], [Activity::admin()->find($foreign->id)->status, Activity::admin()->find($own->id)->status]);
        // Quem responde por ela cancela, e a exclusão segue; manter não depende da permissão de cancelar.
        $owner->post("/activities/{$foreign->id}/cancel")->assertSuccessful();
        $lawyer->post("/publications/{$pub->id}/exclude", ['cancelActivities' => true])->assertOk();
        $this->assertSame('CANCELED', Activity::admin()->find($own->id)->status);
        $kept = $activity($me->id, $second = $this->publication($tenant->id));
        $lawyer->post("/publications/{$second->id}/exclude", ['cancelActivities' => false])->assertOk();
        $this->assertSame('OPEN', Activity::admin()->find($kept->id)->status);
    }

    public function test_excluir_a_publicacao_apaga_o_resumo_do_assistente(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $triage = fn (Publication $p) => CaptainPublicationTriage::admin()->create(['tenantId' => $tenant->id, 'publicationId' => $p->id, 'status' => 'OK', 'urgency' => 'ALTA', 'result' => ['summary' => 'Resumo com o nome da parte'], 'notes' => []]);
        $triage($gone = $this->publication($tenant->id));
        $triage($kept = $this->publication($tenant->id));
        $c->post("/publications/{$gone->id}/exclude")->assertOk();
        $this->assertSame([$kept->id], CaptainPublicationTriage::admin()->where('tenantId', $tenant->id)->pluck('publicationId')->all());
    }

    public function test_importar_o_mesmo_arquivo_de_novo_nao_duplica_nem_avisa_outra_vez(): void
    {
        ['client' => $c, 'user' => $me, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $line = '20/10/2026;DJE;Intimação para manifestação da parte.;'.self::cnj();
        $csv = "data;diario;conteudo;cnj\n$line\n21/10/2026;DJE;Intimação para manifestação da parte.;\n$line\n";
        $first = $c->post('/publications/import', ['csv' => $csv])->assertStatus(201);
        // A linha repetida no próprio arquivo é a mesma publicação; o mesmo texto em outro dia, não.
        $this->assertSame([2, 1, 0], [$first->json('imported'), $first->json('duplicated'), $first->json('rejected')]);
        $alerts = static fn () => Alert::admin()->where('userId', $me->id)->count();
        $this->assertSame(1, $alerts());

        $c->post('/publications/import', ['csv' => $csv])->assertStatus(422)->assertJsonPath('error.code', 'IMPORT_DUPLICATED')
            ->assertJsonPath('error.message', 'Estas publicações já foram importadas.');
        $this->assertSame([2, 1], [Publication::admin()->where('tenantId', $tenant->id)->count(), $alerts()]);

        // Arquivo com linhas novas: só elas entram.
        $more = $c->post('/publications/import', ['csv' => $csv."22/10/2026;DJE;Nova intimação para a parte.;\n"])->assertStatus(201);
        $this->assertSame([1, 3], [$more->json('imported'), $more->json('duplicated')]);
        $this->assertSame([3, 2], [Publication::admin()->where('tenantId', $tenant->id)->count(), $alerts()]);
    }

    public function test_textos_iguais_sem_numero_do_processo_no_mesmo_arquivo_entram_todos(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        // Sem o número, o mesmo texto padrão pode ser de processos diferentes.
        $line = "20/10/2026;DJE;Ciência às partes da decisão proferida.;\n";
        $import = static fn (int $times) => $c->post('/publications/import', ['csv' => "data;diario;conteudo;cnj\n".str_repeat($line, $times)]);
        $first = $import(2)->assertStatus(201);
        $this->assertSame([2, 0], [$first->json('imported'), $first->json('duplicated')]);
        // O mesmo arquivo de novo não acrescenta nada; com uma linha a mais, só ela entra.
        $import(2)->assertStatus(422)->assertJsonPath('error.code', 'IMPORT_DUPLICATED')->assertJsonPath('error.details.duplicated', 2);
        $more = $import(3)->assertStatus(201);
        $this->assertSame([1, 2], [$more->json('imported'), $more->json('duplicated')]);
        $this->assertSame(3, Publication::admin()->where('tenantId', $tenant->id)->count());
    }

    public function test_erro_da_importacao_indica_a_linha_do_arquivo_e_o_nome_da_coluna(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $csv = "data;diario;conteudo;cnj\r\n\r\n20/10/2026;DJE;\"Publicação válida\r\ncom quebra; de linha.\";\r\n;;;\r\nxx;DJE;curto;123\r\n21/10/2026;".str_repeat('d', 201).";;\r\n";
        $r = $c->post('/publications/import', ['csv' => $csv])->assertStatus(201);
        $this->assertSame([
            ['line' => 6, 'message' => 'Data inválida (use AAAA-MM-DD ou DD/MM/AAAA); Conteúdo muito curto; Número do processo: Número CNJ inválido'],
            ['line' => 7, 'message' => 'Diário: Máximo de 200 caracteres; Conteúdo muito curto'],
        ], $r->json('errors'));
        $this->assertSame(['xx', '21/10/2026'], array_column($r->json('rejectedItems'), 'publishedAt'));
        // Sem cabeçalho, a contagem começa na primeira linha.
        $c->post('/publications/import', ['csv' => 'xx;DJE;Publicação com data errada.;'])->assertStatus(422)->assertJsonPath('error.details.errors.0.line', 1);
    }

    public function test_busca_por_texto_nao_vira_numero_de_processo_e_acha_nome_com_e_comercial(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $number = self::cnj('2024');
        $joao = $this->publication($tenant->id, ['content' => 'Texto de João', 'cnjNumber' => $number]);
        $silva = $this->publication($tenant->id, ['source' => 'DJEN', 'content' => 'Autor: SILVA &amp; CIA LTDA']);
        $search = static fn (string $q) => array_column($c->get('/publications?q='.rawurlencode($q))->assertOk()->json('items'), 'id');
        $this->assertSame([], $search('Maria 2024'));
        $this->assertSame([], $search('art. 1023'));
        $this->assertSame([$silva->id], $search('Silva & Cia'));
        foreach ([$number, Validators::formatCnj($number), substr($number, 0, 9), 'Processo '.Validators::formatCnj($number)] as $q) {
            $this->assertSame([$joao->id], $search($q), $q);
        }
    }

    public function test_periodo_inclui_o_dia_mais_antigo_inteiro_a_qualquer_hora(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $today = $this->spToday();
        $day = fn (int $ago) => Carbon::parse($this->addDays($today, -$ago).'T12:00:00-03:00')->utc();
        $this->publication($tenant->id, ['publishedAt' => $day(7)]);
        $this->publication($tenant->id, ['publishedAt' => $day(8)]);
        try {
            foreach (['10:00', '14:00', '23:30'] as $time) {
                Carbon::setTestNow(Carbon::parse("{$today}T$time:00-03:00"));
                $this->assertSame(1, $c->get('/publications?period=7d')->json('total'), $time);
            }
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_editar_workflow_alterado_por_outra_pessoa_e_recusado(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $step = static fn (string $title) => ['title' => $title, 'days' => 1];
        $w = $c->post('/workflows', ['title' => 'Modelo', 'steps' => [$step('A')]])->assertStatus(201)->json();
        $read = $c->get("/workflows/{$w['id']}")->json('version');
        $this->assertSame($w['version'], $read);
        $match = static fn (string $version) => ['If-Match' => $version];
        $saved = $c->put("/workflows/{$w['id']}", ['title' => 'Modelo', 'steps' => [$step('A'), $step('B'), $step('C')]], $match($read))->assertOk();
        $c->put("/workflows/{$w['id']}", ['title' => 'Outro título', 'steps' => [$step('A')]], $match($read))->assertStatus(409)->assertJsonPath('error.code', 'VERSION_CONFLICT');
        $this->assertSame(['Modelo', 3], [$c->get("/workflows/{$w['id']}")->json('title'), count($c->get("/workflows/{$w['id']}")->json('steps'))]);
        $c->put("/workflows/{$w['id']}", ['title' => 'Outro título', 'steps' => [$step('A')]], $match($saved->json('version')))->assertOk();
        // Quem não manda a versão (aplicativo antigo) continua salvando.
        $c->put("/workflows/{$w['id']}", ['title' => 'Sem versão', 'steps' => [$step('A')]])->assertOk();
    }
}
