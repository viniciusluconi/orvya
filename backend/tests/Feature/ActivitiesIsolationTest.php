<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\HearingSuggestionFeedback;
use App\Models\KanbanBoard;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\OutboundMessage;
use App\Models\Publication;
use App\Models\UserPreference;
use App\Modules\Alerts\AlertsService;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Isolamento entre escritórios e autorização dentro do escritório nas rotas da rotina (isolation.*.test.ts e office-authorization.api.test.ts). */
class ActivitiesIsolationTest extends TestCase
{
    use ActivitiesHelpers;

    private const STEPS = [['title' => 'Passo', 'days' => 1]];

    private function membership(string $tenantId, string $userId)
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId);
    }

    public function test_alertas_nao_enviam_dados_a_usuario_alheio_ou_com_vinculo_revogado_inclusive_por_email(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $foreign] = $this->createTenantWithOwner();
        $this->userPreferences($user->id);
        $this->userPreferences($foreign->id);
        $alerts = app(AlertsService::class);
        $title = 'Segredo-'.self::uid();
        $input = ['tenantId' => $tenant->id, 'category' => 'TASK', 'title' => $title, 'email' => true];
        $messages = static fn () => OutboundMessage::admin()->where('tenantId', $tenant->id)->where('to', $user->email)->where('template', 'alert.task');

        $this->membership($tenant->id, $user->id)->update(['status' => 'INACTIVE']);
        $this->assertSame(0, $alerts->notify([$user->id, $foreign->id], $input));
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenant->id)->where('title', $title)->count());
        $this->assertSame(0, $messages()->count());

        $this->membership($tenant->id, $user->id)->update(['status' => 'ACTIVE']);
        $this->assertSame(1, $alerts->notify($user->id, $input));
        $sent = $messages()->get();
        $this->assertCount(1, $sent);
        // O e-mail reproduz a notificação só para quem tem o vínculo ativo, e o envio confere o acesso de novo.
        $this->assertSame("$title — Orvya", $sent[0]->subject);
        $this->assertStringContainsString($title, (string) $sent[0]->payload['html']);
        $this->assertSame(['userId' => $user->id], $sent[0]->payload['authorization']);
        $this->assertSame(0, OutboundMessage::admin()->where('to', $foreign->email)->where('subject', 'like', "%$title%")->count());
    }

    public function test_ical_agrega_somente_escritorios_autorizados_e_respeita_revogacao_e_rotacao_do_token(): void
    {
        ['user' => $user, 'tenant' => $a] = $this->createTenantWithOwner();
        ['user' => $otherUser, 'tenant' => $b] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $b->id, 'userId' => $user->id, 'profile' => 'COORDINATOR', 'isAdmin' => true, 'canAccessFinancial' => true, 'canAccessHonoraries' => true, 'status' => 'ACTIVE']);
        $path = '/api/v1/ical/'.$this->userPreferences($user->id)->icalToken.'.ics';
        $event = static fn (string $tenantId, string $title, string $owner) => Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'EVENT', 'title' => $title, 'startAt' => Carbon::now(), 'responsibleId' => $owner, 'createdById' => $owner]);
        $inA = $event($a->id, "iCal {$a->id}", $user->id);
        $inB = $event($b->id, "iCal {$b->id}", $user->id);
        $secret = $event($b->id, 'Outro usuário', $otherUser->id);

        $both = $this->call('GET', $path);
        $both->assertOk();
        $this->assertStringContainsString("UID:{$inA->id}@", $both->getContent());
        $this->assertStringContainsString("UID:{$inB->id}@", $both->getContent());
        $this->assertStringNotContainsString($secret->id, $both->getContent());

        $this->membership($b->id, $user->id)->update(['status' => 'INACTIVE']);
        $onlyA = $this->call('GET', $path)->getContent();
        $this->assertStringContainsString($inA->id, $onlyA);
        $this->assertStringNotContainsString($inB->id, $onlyA);

        UserPreference::admin()->where('userId', $user->id)->update(['icalToken' => 'rotated-'.self::uid()]);
        $this->call('GET', $path)->assertStatus(404);
    }

    /** @return array<string, array{string, string, string}> */
    public static function references(): array
    {
        $cases = [];
        foreach ([
            ['Activity', 'parentActivityId', 'Activity'],
            ['Activity', 'kanbanBoardId', 'KanbanBoard'],
            ['Activity', 'recurrenceParentId', 'Activity'],
            ['Activity', 'sourcePublicationId', 'Publication'],
            ['Activity', 'sourceMovementId', 'Movement'],
            ['Comment', 'matterId', 'Matter'],
            ['Alert', 'userId', 'Membership'],
            ['HearingSuggestionFeedback', 'movementId', 'Movement'],
            ['HearingSuggestionFeedback', 'userId', 'Membership'],
        ] as $case) {
            $cases["{$case[0]}.{$case[1]}"] = $case;
        }

        return $cases;
    }

    /** Uma linha de cada modelo envolvido, como o `beforeAll` de isolation.references. @return array<string, mixed> */
    private function referenceRows(): array
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $base = ['tenantId' => $tenant->id];
        $person = ['responsibleId' => $user->id, 'createdById' => $user->id];
        $matter = Matter::admin()->create($base + $person + ['type' => 'CASE', 'title' => 'Processo']);
        $movement = Movement::admin()->create($base + ['matterId' => $matter->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => 'Andamento']);

        return [
            'tenantId' => $tenant->id,
            'Membership' => (object) ['id' => $user->id],
            'Matter' => $matter,
            'Movement' => $movement,
            'KanbanBoard' => KanbanBoard::admin()->create($base + ['name' => 'Quadro']),
            'Activity' => Activity::admin()->create($base + $person + ['type' => 'TASK', 'title' => 'Tarefa']),
            'Comment' => Comment::admin()->create($base + ['text' => 'Comentário']),
            'Publication' => Publication::admin()->create($base + ['source' => 'MANUAL', 'publishedAt' => Carbon::now(), 'content' => 'Publicação']),
            'Alert' => Alert::admin()->create($base + ['userId' => $user->id, 'category' => 'TASK', 'title' => 'Alerta']),
            'HearingSuggestionFeedback' => HearingSuggestionFeedback::admin()->create($base + ['userId' => $user->id, 'movementId' => $movement->id, 'vote' => 'UP', 'source' => 'USER', 'rule' => 'SCHEDULED/AGENDADA_PARA', 'action' => 'CREATE', 'signature' => 'CREATE|2026-12-18|10:00', 'movementText' => 'Audiência agendada', 'suggestion' => new \stdClass]),
        ];
    }

    #[DataProvider('references')]
    public function test_referencia_exige_o_escritorio_do_alvo(string $model, string $field, string $target): void
    {
        $here = $this->referenceRows();
        $there = $this->referenceRows();
        $class = "App\\Models\\$model";
        $id = $here[$model]->id;
        $local = $here[$target]->id;
        Ctx::runAsTenant($here['tenantId'], function () use ($class, $id, $field, $local, $there, $target, $model) {
            $class::query()->where('id', $id)->update([$field => $local]);
            try {
                $class::query()->where('id', $id)->update([$field => $there[$target]->id]);
                $this->fail("$model.$field aceitou um alvo de outro escritório.");
            } catch (QueryException) {
                // A referência cruzada é recusada pelo banco.
            }
        });
        $this->assertSame($local, $class::admin()->where('id', $id)->value($field));
    }

    /** @return array{owner: array, creator: array, colleague: array, tenantId: string} */
    private function office(): array
    {
        $owner = $this->createTenantWithOwner();

        return ['owner' => $owner, 'creator' => $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER'), 'colleague' => $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER'), 'tenantId' => $owner['tenant']->id];
    }

    /** Processo privado do autor, com tarefa e atendimento vinculados. @return array{matter: Matter, task: Activity, consultation: Consultation} */
    private function privateItems(array $office): array
    {
        $userId = $office['creator']['user']->id;
        $base = ['tenantId' => $office['tenantId'], 'responsibleId' => $userId, 'createdById' => $userId];
        $matter = Matter::admin()->create($base + ['type' => 'CASE', 'title' => 'Processo '.self::uid(), 'visibility' => 'PRIVATE']);

        return [
            'matter' => $matter,
            'task' => Activity::admin()->create($base + ['matterId' => $matter->id, 'type' => 'TASK', 'title' => 'Tarefa '.self::uid()]),
            'consultation' => Consultation::admin()->create($base + ['matterId' => $matter->id, 'subject' => 'Relato '.self::uid()]),
        ];
    }

    public function test_tarefa_de_processo_privado_excluido_segue_oculta_a_quem_nao_via_o_processo(): void
    {
        $o = $this->office();
        ['matter' => $matter, 'task' => $task] = $this->privateItems($o);
        $o['creator']['client']->del("/matters/{$matter->id}")->assertStatus(204);
        $this->assertSame([null, $matter->id], array_values(Activity::admin()->where('id', $task->id)->first(['matterId', 'restrictedMatterId'])->only(['matterId', 'restrictedMatterId'])));
        $o['colleague']['client']->get("/activities/{$task->id}")->assertStatus(404);
        $o['owner']['client']->get("/activities/{$task->id}")->assertStatus(200);
        $detail = $o['creator']['client']->get("/activities/{$task->id}");
        $detail->assertStatus(200);
        $this->assertArrayNotHasKey('restrictedMatterId', $detail->json());
    }

    public function test_workflow_em_tarefa_desvinculada_mantem_a_restricao_nas_filhas(): void
    {
        $o = $this->office();
        ['matter' => $matter, 'task' => $task] = $this->privateItems($o);
        $o['creator']['client']->del("/matters/{$matter->id}")->assertStatus(204);
        $workflow = $o['owner']['client']->post('/workflows', ['title' => 'Modelo', 'steps' => self::STEPS]);
        $applied = $o['creator']['client']->post("/activities/{$task->id}/apply-workflow", ['workflowId' => $workflow->json('id')]);
        $this->assertLessThan(300, $applied->getStatusCode(), $applied->getContent());
        $o['colleague']['client']->get('/activities/'.$applied->json('ids.0'))->assertStatus(404);
    }

    public function test_workflows_leitura_para_todos_mutacao_so_para_administrador(): void
    {
        $o = $this->office();
        ['client' => $collaborator] = $this->addMember($o['tenantId'], 'COLLABORATOR');
        $workflow = $o['owner']['client']->post('/workflows', ['title' => 'Modelo', 'steps' => self::STEPS]);
        $workflow->assertStatus(201);
        $collaborator->get('/workflows')->assertStatus(200);
        $collaborator->post('/workflows', ['title' => 'Meu', 'steps' => self::STEPS])->assertStatus(403);
        $collaborator->put('/workflows/'.$workflow->json('id'), ['title' => 'X', 'steps' => self::STEPS])->assertStatus(403);
        $collaborator->del('/workflows/'.$workflow->json('id'))->assertStatus(403);
    }

    public function test_quadros_integrante_cria_e_renomeia_so_administrador_apaga_quadro_ou_remove_coluna(): void
    {
        $o = $this->office();
        $colleague = $o['colleague']['client'];
        $board = $colleague->post('/kanban/boards', ['name' => 'Equipe', 'columns' => [['name' => 'A', 'position' => 1], ['name' => 'B', 'position' => 2]]]);
        $board->assertStatus(201);
        $id = $board->json('id');
        $columns = array_map(static fn (array $c) => ['id' => $c['id'], 'name' => $c['name'], 'position' => $c['position'], 'mapsToStatus' => null], $board->json('columns'));
        $colleague->put("/kanban/boards/$id", ['name' => 'Equipe 2', 'columns' => $columns])->assertStatus(200);
        $colleague->put("/kanban/boards/$id", ['name' => 'Equipe 2', 'columns' => array_slice($columns, 0, 1)])->assertStatus(403);
        $colleague->del("/kanban/boards/$id")->assertStatus(403);
        $o['owner']['client']->del("/kanban/boards/$id")->assertStatus(204);
    }

    public function test_filho_e_pai_ocultos_nao_aparecem_e_pai_oculto_nao_vincula(): void
    {
        $o = $this->office();
        $hidden = $this->privateItems($o);
        $colleagueId = $o['colleague']['user']->id;
        $creatorId = $o['creator']['user']->id;
        $colleague = $o['colleague']['client'];
        $open = Activity::admin()->create(['tenantId' => $o['tenantId'], 'type' => 'TASK', 'title' => 'Pública', 'responsibleId' => $colleagueId, 'createdById' => $colleagueId]);
        $child = Activity::admin()->create(['tenantId' => $o['tenantId'], 'type' => 'TASK', 'title' => 'Filha oculta', 'matterId' => $hidden['matter']->id, 'parentActivityId' => $open->id, 'responsibleId' => $creatorId, 'createdById' => $creatorId]);
        $this->assertSame([], $colleague->get("/activities/{$open->id}")->json('children'));
        $this->assertSame([$child->id], array_column($o['creator']['client']->get("/activities/{$open->id}")->json('children'), 'id'));
        // Título válido: a recusa precisa vir do vínculo, não da falta do título cadastrado.
        $input = $this->catalogTitle($o['owner']['client'], 'TASK', 'Sondagem') + ['taskListId' => $this->defaultList($colleague), 'dueDate' => '2026-11-10', 'responsibleId' => $colleagueId, 'parentActivityId' => $hidden['task']->id];
        $colleague->post('/activities', $input)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'parentActivityId');
    }

    public function test_tarefa_so_do_atendimento_oculto_fica_oculta(): void
    {
        $o = $this->office();
        ['consultation' => $consultation] = $this->privateItems($o);
        $creatorId = $o['creator']['user']->id;
        $task = Activity::admin()->create(['tenantId' => $o['tenantId'], 'consultationId' => $consultation->id, 'responsibleId' => $creatorId, 'createdById' => $creatorId, 'type' => 'TASK', 'title' => 'Retorno do relato']);
        $o['colleague']['client']->get("/activities/{$task->id}")->assertStatus(404);
        $o['creator']['client']->get("/activities/{$task->id}")->assertStatus(200);
    }
}
