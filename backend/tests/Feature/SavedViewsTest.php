<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\SavedView;
use App\Models\SavedViewOrder;
use App\Models\Team;
use App\Models\TeamMember;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Visões salvas das listas: quem vê cada visão, quem a altera, a ordem das abas de cada pessoa e os filtros das abas padrão. */
class SavedViewsTest extends TestCase
{
    private function saveView(array $client, array $body, int $status = 201): array
    {
        $res = $client['client']->post('/saved-views', $body + ['module' => 'MATTERS', 'config' => ['params' => ['filters' => '{"status":"ACTIVE"}', 'sort' => 'title:asc', 'cols' => 'monitor']]]);
        $this->assertSame($status, $res->getStatusCode(), $res->getContent());

        return $res->json() ?? [];
    }

    private function names(array $client, string $module = 'MATTERS'): array
    {
        return collect($client['client']->get("/saved-views?module=$module")->assertOk()->json())->pluck('name')->all();
    }

    public function test_visao_pessoal_da_equipe_e_do_escritorio(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $ana = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $bia = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Trabalhista']);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $ana['user']->id]);

        $mine = $this->saveView($ana, ['name' => 'Meus urgentes']);
        $this->assertEquals(['params' => ['filters' => '{"status":"ACTIVE"}', 'sort' => 'title:asc', 'cols' => 'monitor']], $mine['config']);
        $this->assertTrue($mine['canEdit']);
        $this->saveView($ana, ['name' => 'Da equipe', 'visibility' => 'TEAM', 'teamId' => $team->id]);
        // Equipe de que a pessoa não faz parte e escritório todo (só administrador) são recusados.
        $this->saveView($bia, ['name' => 'Alheia', 'visibility' => 'TEAM', 'teamId' => $team->id], 422);
        $this->saveView($ana, ['name' => 'Geral', 'visibility' => 'OFFICE'], 422);
        $this->saveView($owner, ['name' => 'Do escritório', 'visibility' => 'OFFICE']);

        $this->assertSame(['Meus urgentes', 'Da equipe', 'Do escritório'], $this->names($ana));
        $this->assertSame(['Do escritório'], $this->names($bia));
        $this->assertSame(['Do escritório'], $this->names($owner), 'A visão pessoal e a de equipe alheia não aparecem nem para o titular');
        $this->assertSame([], $this->names($ana, 'CONTACTS'));
    }

    public function test_so_quem_criou_altera_e_os_demais_duplicam(): void
    {
        $owner = $this->createTenantWithOwner();
        $ana = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $office = $this->saveView($owner, ['name' => 'Ativos', 'visibility' => 'OFFICE']);

        $ana['client']->put("/saved-views/{$office['id']}", ['name' => 'Meu nome'])->assertStatus(403);
        $ana['client']->del("/saved-views/{$office['id']}")->assertStatus(403);
        $copy = $ana['client']->post("/saved-views/{$office['id']}/duplicate")->assertStatus(201)->json();
        $this->assertSame('Cópia de Ativos', $copy['name']);
        $this->assertSame('PERSONAL', $copy['visibility']);
        $this->assertSame($office['config'], $copy['config']);

        $ana['client']->put("/saved-views/{$copy['id']}", ['name' => 'Ativos da Ana', 'config' => ['params' => ['q' => 'silva']]])
            ->assertOk()->assertJsonPath('name', 'Ativos da Ana')->assertJsonPath('config.params.q', 'silva');
        $owner['client']->put("/saved-views/{$office['id']}", ['visibility' => 'PERSONAL'])->assertOk();
        $this->assertSame(['Ativos da Ana'], $this->names($ana));

        // O administrador apaga visão compartilhada de outra pessoa, mas não a pessoal.
        $shared = $this->saveView($owner, ['name' => 'Compartilhada', 'visibility' => 'OFFICE']);
        $owner['client']->del("/saved-views/{$copy['id']}")->assertStatus(404);
        $ana['client']->del("/saved-views/{$copy['id']}")->assertStatus(204);
        $this->assertNull(SavedView::admin()->find($copy['id']));
        $this->assertNotNull(SavedView::admin()->find($shared['id']));
    }

    public function test_ordem_das_abas_e_de_cada_pessoa(): void
    {
        $owner = $this->createTenantWithOwner();
        $ana = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $a = $this->saveView($owner, ['name' => 'A', 'visibility' => 'OFFICE']);
        $b = $this->saveView($owner, ['name' => 'B', 'visibility' => 'OFFICE']);
        $c = $this->saveView($ana, ['name' => 'C']);

        $ana['client']->put('/saved-views/order', ['module' => 'MATTERS', 'ids' => [$c['id'], $b['id'], 'nao-existe']])
            ->assertOk()->assertJsonPath('ids', [$c['id'], $b['id']]);
        // As visões fora da ordem gravada ficam no fim; a ordem do titular não muda.
        $this->assertSame(['C', 'B', 'A'], $this->names($ana));
        $this->assertSame(['A', 'B'], $this->names($owner));
        $ana['client']->put('/saved-views/order', ['module' => 'MATTERS', 'ids' => [$a['id']]])->assertOk();
        $this->assertSame(['A', 'B', 'C'], $this->names($ana));
        $this->assertSame(1, SavedViewOrder::admin()->where('userId', $ana['user']->id)->count());
    }

    public function test_validacao_e_limite(): void
    {
        $owner = $this->createTenantWithOwner();
        $this->saveView($owner, ['name' => '  '], 422);
        $this->saveView($owner, ['name' => 'X', 'module' => 'NOPE'], 422);
        $this->saveView($owner, ['name' => 'Equipe', 'visibility' => 'TEAM'], 422);
        $owner['client']->get('/saved-views?module=NOPE')->assertStatus(422);
        foreach (range(1, 30) as $i) {
            SavedView::admin()->create(['tenantId' => $owner['tenant']->id, 'module' => 'CONTACTS', 'name' => "V$i", 'ownerId' => $owner['user']->id, 'config' => ['params' => []]]);
        }
        $owner['client']->post('/saved-views', ['module' => 'CONTACTS', 'name' => 'Mais uma', 'config' => ['params' => (object) []]])
            ->assertStatus(422)->assertJsonPath('error.code', 'SAVED_VIEW_LIMIT');
    }

    public function test_isolamento_entre_escritorios(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $view = $this->saveView($a, ['name' => 'Do A', 'visibility' => 'OFFICE']);
        $a['client']->put('/saved-views/order', ['module' => 'MATTERS', 'ids' => [$view['id']]])->assertOk();

        $this->assertSame([], $this->names($b));
        $b['client']->put("/saved-views/{$view['id']}", ['name' => 'Invadida'])->assertStatus(404);
        $b['client']->post("/saved-views/{$view['id']}/duplicate")->assertStatus(404);
        $b['client']->del("/saved-views/{$view['id']}")->assertStatus(404);
        // Com o RLS, o escritório B não lê as linhas do A nem pela consulta direta.
        Ctx::runAsTenant($b['tenant']->id, function () use ($view) {
            $this->assertNull(SavedView::query()->find($view['id']));
            $this->assertSame(0, SavedViewOrder::query()->count());
        });
        $this->assertSame('Do A', SavedView::admin()->findOrFail($view['id'])->name);
    }

    public function test_filtros_das_abas_meus_e_sem_responsavel(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $ana = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Cível']);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $ana['user']->id]);
        $contact = static fn (string $by, string $name) => Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $by]);
        $c = $contact($ana['user']->id, 'Da Ana');
        $contact($owner['user']->id, 'Do titular');
        $names = static fn ($res) => collect($res->assertOk()->json('items'))->pluck('name')->sort()->values()->all();
        $this->assertSame(['Da Ana'], $names($ana['client']->get('/contacts?mine=true')));
        $this->assertCount(2, $names($ana['client']->get('/contacts')));

        $base = ['tenantId' => $tenantId, 'type' => 'CASE', 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'createdById' => $owner['user']->id];
        Matter::admin()->create($base + ['title' => 'Com pessoa', 'responsibleId' => $ana['user']->id]);
        Matter::admin()->create($base + ['title' => 'Só da equipe', 'responsibleTeamId' => $team->id]);
        $titles = fn (array $filters) => collect($ana['client']->post('/matters/search', $filters)->assertOk()->json('items'))->pluck('title')->sort()->values()->all();
        $this->assertSame(['Só da equipe'], $titles(['unassigned' => true]));
        $this->assertSame(['Com pessoa', 'Só da equipe'], $titles(['responsibleIds' => [$ana['user']->id]]));

        foreach ([$ana['user']->id => 'Da Ana', $owner['user']->id => 'Do titular'] as $responsible => $subject) {
            Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => $subject, 'clientIds' => [$c->id], 'responsibleId' => $responsible, 'createdById' => $owner['user']->id]);
        }
        $subjects = static fn ($res) => collect($res->assertOk()->json('items'))->pluck('subject')->sort()->values()->all();
        $this->assertSame(['Da Ana'], $subjects($ana['client']->get('/consultations?mine=true')));

        $act = ['tenantId' => $tenantId, 'type' => 'TASK', 'dueDate' => Carbon::today(), 'createdById' => $owner['user']->id];
        Activity::admin()->create($act + ['title' => 'Com responsável', 'responsibleId' => $ana['user']->id]);
        Activity::admin()->create($act + ['title' => 'Da equipe', 'responsibleTeamId' => $team->id]);
        $tasks = static fn ($res) => collect($res->assertOk()->json('items'))->pluck('title')->sort()->values()->all();
        $this->assertSame(['Da equipe'], $tasks($ana['client']->get('/activities?unassigned=true&types=TASK')));
    }
}
