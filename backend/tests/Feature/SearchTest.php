<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Folder;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\Membership;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Tests\TestCase;

/** Porte de apps/api/test/search.api.test.ts e dos casos de sugestões em isolation e review. */
class SearchTest extends TestCase
{
    private function matter(array $t, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    public function test_retorna_resultados_por_tipo_sem_acento_respeitando_visibilidade_e_escritorio(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $tenantId = $t['tenant']->id;
        $userId = $t['user']->id;
        $word = 'Açaí'.self::uid();
        $plain = Str::lower(Str::ascii($word));
        $c = $client->post('/contacts', ['kind' => 'PERSON', 'name' => "Contato $word", 'isClient' => true]);
        $pub = $this->matter($t, ['title' => "Processo $word", 'cnjNumber' => '10012345620268260100']);
        $this->matter($t, ['type' => 'CASE', 'title' => "Caso $word"]);
        MatterInstance::admin()->create(['tenantId' => $tenantId, 'matterId' => $pub->id, 'kind' => 'APPEAL', 'instance' => 'SECOND']);
        $lawyer = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $priv = $this->matter($t, ['title' => "Privado $word", 'visibility' => 'PRIVATE']);
        Activity::insertRows([
            ['tenantId' => $tenantId, 'type' => 'TASK', 'title' => "Tarefa $word", 'responsibleId' => $userId, 'createdById' => $userId],
            ['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => "Prazo $word", 'dueDate' => '2026-11-14', 'responsibleId' => $userId, 'createdById' => $userId, 'matterId' => $priv->id],
            ['tenantId' => $tenantId, 'type' => 'HEARING', 'title' => "Audiência $word", 'startAt' => '2026-11-20 13:00:00.000', 'responsibleId' => $userId, 'createdById' => $userId],
        ], 'admin');
        Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => "Atendimento $word", 'responsibleId' => $userId, 'createdById' => $userId]);

        $all = $client->get('/search?q='.urlencode($plain));
        $all->assertOk();
        $types = array_column($all->json(), 'type');
        sort($types);
        $this->assertSame(['appeal', 'case', 'consultation', 'contact', 'deadline', 'hearing', 'lawsuit', 'lawsuit', 'task'], $types);
        $byType = collect($all->json())->keyBy('type');
        $this->assertSame("/app/contacts/{$c->json('id')}/data", $byType['contact']['link']);
        $this->assertMatchesRegularExpression('/^\/app\/workspace\?activity=/', $byType['task']['link']);
        $this->assertSame('Tarefa', $byType['task']['typeLabel']);
        $this->assertSame('20/11/2026, 10:00', $byType['hearing']['subtitle']);
        $this->assertStringStartsWith('14/11/2026', $byType['deadline']['subtitle']);
        $this->assertStringContainsString("Privado $word", $byType['deadline']['subtitle']);
        $this->assertSame('Cliente', $byType['contact']['subtitle']);
        $this->assertSame("/app/matters/{$pub->id}?instance=", substr($byType['appeal']['link'], 0, strlen("/app/matters/{$pub->id}?instance=")));
        $this->assertSame('2º Grau', $byType['appeal']['subtitle']);

        $onlyLawsuits = $client->get('/search?q='.urlencode($plain).'&type=lawsuit');
        $this->assertSame(['lawsuit'], array_values(array_unique(array_column($onlyLawsuits->json(), 'type'))));
        $this->assertContains($pub->id, array_column($client->get('/search?q=1001234-56.2026&type=lawsuit')->json(), 'id'));

        // Advogado sem acesso ao processo privado não vê o processo nem o prazo vinculado.
        $lr = $lawyer['client']->get('/search?q='.urlencode($plain))->json();
        $this->assertNotContains($priv->id, array_column($lr, 'id'));
        $this->assertNotContains('deadline', array_column($lr, 'type'));

        // Outro escritório não enxerga nada.
        $other = $this->createTenantWithOwner();
        $this->assertSame([], $other['client']->get('/search?q='.urlencode($plain))->json());
        $this->assertSame([], $client->get('/search?q=a')->json());
        $client->get('/search?q=abc&type=xyz')->assertStatus(422);
    }

    public function test_pesquisa_ficha_simples_com_zeros_e_prefixada(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $first = $this->matter($t, ['title' => 'Ficha simples '.self::uid()]);
        $second = $this->matter($t, ['type' => 'CASE', 'title' => 'Outra ficha '.self::uid()]);
        foreach (['1', '0001', 'Ficha 0001'] as $term) {
            $response = $client->get('/search?q='.urlencode($term));
            $response->assertOk();
            $this->assertSame($first->id, $response->json('0.id'));
            $this->assertStringContainsString('Ficha 0001', $response->json('0.subtitle'));
        }
        foreach (['2', '0002', 'Ficha 0002'] as $term) {
            $encoded = urlencode($term);
            $hit = collect($client->get("/search?q=$encoded")->json())->firstWhere('id', $second->id);
            $this->assertStringContainsString('Ficha 0002', $hit['subtitle']);
            $this->assertContains($second->id, array_column($client->get("/suggest?type=matter&q=$encoded")->json(), 'id'));
            $this->assertContains($second->id, array_column($client->post('/matters/search', ['q' => $term])->json('items'), 'id'));
        }
        $this->assertSame([], $this->createTenantWithOwner()['client']->get('/search?q=0002')->json());
        Matter::admin()->where('id', $second->id)->update(['visibility' => 'PRIVATE']);
        $lawyer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $this->assertSame([], $lawyer['client']->get('/search?q=Ficha%200002')->json());
        $client->get('/search?q=Ficha&limit=0')->assertStatus(422);
    }

    public function test_nao_retorna_atividades_de_processo_excluido(): void
    {
        $t = $this->createTenantWithOwner();
        $title = 'Atividade sigilosa '.self::uid();
        $matter = $this->matter($t, ['type' => 'CASE', 'title' => 'Caso excluído']);
        $activity = Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => $title, 'matterId' => $matter->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $q = urlencode($title);
        $this->assertContains($activity->id, array_column($t['client']->get("/search?q=$q")->json(), 'id'));
        Matter::admin()->where('id', $matter->id)->update(['deletedAt' => Carbon::now()]);
        $this->assertSame([], $t['client']->get("/search?q=$q")->json());
        $t['client']->get("/activities/{$activity->id}")->assertStatus(404);
    }

    public function test_sugestoes_por_tipo(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $tenantId = $t['tenant']->id;
        $client->post('/contacts', ['kind' => 'PERSON', 'name' => 'Sugestão Teste', 'isClient' => true, 'nickname' => 'Apelido'])->assertStatus(201);
        $client->post('/contacts', ['kind' => 'COMPANY', 'name' => 'Sugestão Contato', 'isClient' => false, 'nickname' => 'Só Contato'])->assertStatus(201);
        $r = $client->get('/suggest?type=client&q=Sugest');
        $r->assertOk();
        $this->assertSame('Sugestão Teste', $r->json('0.label'));
        $this->assertCount(1, $r->json());
        $this->assertSame('Cliente', $r->json('0.sublabel'));
        $contacts = $client->get('/suggest?q=Apelido')->json();
        $this->assertSame('PERSON', $contacts[0]['kind']);
        $this->assertSame('Só Contato', collect($client->get('/suggest?type=contact&q=Sugest')->json())->firstWhere('label', 'Sugestão Contato')['sublabel']);

        $title = 'Matéria '.self::uid();
        $m = $this->matter($t, ['title' => $title, 'cnjNumber' => '10012345620268260100', 'actionType' => "Ação $title"]);
        $byCnj = $client->get('/suggest?type=lawsuit&q=1001234-56')->json();
        $this->assertSame($m->id, $byCnj[0]['id']);
        $this->assertSame('MATTER', $byCnj[0]['kind']);
        $this->assertSame('LAWSUIT', $byCnj[0]['matterType']);
        $this->assertSame('Ficha 0001 · 1001234-56.2026.8.26.0100', $byCnj[0]['sublabel']);
        $case = $this->matter($t, ['type' => 'CASE', 'title' => "Caso $title"]);
        $this->assertSame('Ficha 0002 · Extrajudicial', collect($client->get('/suggest?type=matter&q='.urlencode($title))->json())->firstWhere('id', $case->id)['sublabel']);
        $this->assertNotContains($case->id, array_column($client->get('/suggest?type=lawsuit&q='.urlencode($title))->json(), 'id'));
        $this->assertSame([['id' => "Ação $title", 'label' => "Ação $title"]], $client->get('/suggest?type=action-type&q='.urlencode($title))->json());
        $cons = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => "Atendimento $title", 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $mixed = $client->get('/suggest?type=matter-or-consultation&q='.urlencode($title).'&limit=3')->json();
        $this->assertCount(3, $mixed);
        $this->assertSame(['id' => $cons->id, 'label' => "Atendimento $title", 'sublabel' => 'Atendimento', 'kind' => 'CONSULTATION'], collect($mixed)->firstWhere('id', $cons->id));

        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe Alfa']);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $t['user']->id]);
        Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe Vazia']);
        $this->assertSame([['id' => $team->id, 'label' => 'Equipe Alfa'], ['id' => Team::admin()->where('tenantId', $tenantId)->where('name', 'Equipe Vazia')->value('id'), 'label' => 'Equipe Vazia']], $client->get('/suggest?type=team')->json());
        $users = $client->get('/suggest?type=user&q='.urlencode(substr($t['user']->name, 0, 7)))->json();
        $this->assertSame([['id' => $t['user']->id, 'label' => $t['user']->name, 'sublabel' => $t['email']]], $users);
        $responsible = collect($client->get('/suggest?type=responsible')->json());
        $this->assertSame('USER', $responsible->firstWhere('id', $t['user']->id)['kind']);
        $this->assertSame('Equipe · 1 membro', $responsible->firstWhere('id', $team->id)['sublabel']);
        $this->assertNull($responsible->firstWhere('label', 'Equipe Vazia'));

        $code = 'TZ'.strtoupper(self::uid());
        $court = Court::admin()->create(['code' => $code, 'name' => 'Tribunal Sintético', 'kind' => 'JUSTICA_ESTADUAL']);
        $this->assertSame([['id' => $court->id, 'label' => $code, 'sublabel' => 'Tribunal Sintético', 'code' => $code]], $client->get("/suggest?type=court&q=$code")->json());
        $folder = Folder::admin()->create(['tenantId' => $tenantId, 'name' => 'Pasta X', 'number' => '77']);
        $this->assertSame([['id' => $folder->id, 'label' => '77 — Pasta X']], $client->get('/suggest?type=folder&q=Pasta')->json());
        $role = StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Assistente '.self::uid()]);
        $this->assertSame([['id' => $role->id, 'label' => $role->name, 'oppositeId' => null]], $client->get('/suggest?type=stakeholder-role&q='.urlencode($role->name))->json());

        foreach (['/suggest?limit=-1', '/suggest?limit=1.5', '/suggest?q[x]=x', '/suggest?type=inexistente'] as $url) {
            $client->get($url)->assertStatus(422);
        }
    }

    public function test_sugestoes_respeitam_processos_privados_e_outro_escritorio(): void
    {
        $owner = $this->createTenantWithOwner();
        $lawyer = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $title = 'Privado '.self::uid();
        $matter = $this->matter($owner, ['type' => 'LAWSUIT', 'title' => $title, 'visibility' => 'PRIVATE', 'actionType' => $title]);
        $q = urlencode($title);
        foreach (['matter', 'lawsuit', 'matter-or-consultation', 'action-type'] as $type) {
            $result = $lawyer['client']->get("/suggest?type=$type&q=$q");
            $result->assertOk();
            $this->assertStringNotContainsString($title, $result->getContent());
        }
        $this->assertContains($matter->id, array_column($owner['client']->get("/suggest?type=matter&q=$q")->json(), 'id'));
        $team = Team::admin()->create(['tenantId' => $owner['tenant']->id, 'name' => 'Equipe '.self::uid()]);
        Matter::admin()->where('id', $matter->id)->update(['visibility' => 'TEAM', 'teamId' => $team->id]);
        $this->assertSame([], $lawyer['client']->get("/suggest?type=matter&q=$q")->json());
        TeamMember::admin()->create(['tenantId' => $owner['tenant']->id, 'teamId' => $team->id, 'userId' => $lawyer['user']->id]);
        // O vínculo de equipe é lido a cada requisição.
        $this->assertSame($matter->id, $lawyer['client']->get("/suggest?type=matter&q=$q")->json('0.id'));
        $other = $this->createTenantWithOwner();
        foreach (['contact', 'matter', 'consultation', 'team', 'folder'] as $type) {
            $this->assertStringNotContainsString($title, $other['client']->get("/suggest?type=$type&q=$q")->getContent());
        }
        $this->assertSame('[]', $other['client']->get("/search?q=$q")->getContent());
    }

    public function test_lista_de_membros_e_equipes(): void
    {
        $t = $this->createTenantWithOwner(['name' => 'Escritório Listas']);
        $tenantId = $t['tenant']->id;
        $member = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $invited = $this->addMember($tenantId, 'COLLABORATOR');
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $invited['user']->id)->update(['status' => 'INVITED', 'inviteName' => 'Áurea Convidada', 'acceptedAt' => null]);
        $list = $t['client']->get('/lookups/members');
        $list->assertOk();
        $byUser = collect($list->json())->keyBy('userId');
        $this->assertCount(3, $byUser);
        $this->assertSame('Áurea Convidada', $byUser[$invited['user']->id]['name']);
        $this->assertSame('INVITED', $byUser[$invited['user']->id]['status']);
        $this->assertSame($member['user']->name, $byUser[$member['user']->id]['name']);
        $this->assertSame('COORDINATOR', $byUser[$t['user']->id]['profile']);
        $this->assertTrue($byUser[$t['user']->id]['isAdmin']);
        // Ordem pelo nome exibido, com acento conforme pt-BR.
        $this->assertSame('Áurea Convidada', $list->json('0.name'));
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe B']);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $member['user']->id]);
        $this->assertSame([['id' => $team->id, 'name' => 'Equipe B', 'memberIds' => [$member['user']->id]]], $t['client']->get('/lookups/teams')->json());
    }

    public function test_cria_qualificacao_e_o_par_no_escritorio(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $single = $client->post('/stakeholder-roles', ['name' => 'Perito']);
        $single->assertStatus(201);
        $this->assertSame($t['tenant']->id, $single->json('tenantId'));
        $this->assertNull($single->json('oppositeId'));
        $client->post('/stakeholder-roles', ['name' => 'PERITO'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Esta qualificação já existe.');
        $client->post('/stakeholder-roles', ['name' => 'x'])->assertStatus(422);
        $pair = $client->post('/stakeholder-roles', ['name' => 'Denunciante', 'oppositeName' => 'Denunciado']);
        $pair->assertStatus(201);
        $this->assertSame('Denunciado', StakeholderRole::admin()->find($pair->json('oppositeId'))->name);
        $this->assertSame($pair->json('id'), StakeholderRole::admin()->find($pair->json('oppositeId'))->oppositeId);
        $other = $this->createTenantWithOwner();
        $other['client']->post('/stakeholder-roles', ['name' => 'Perito'])->assertStatus(201);
    }

    public function test_qualificacao_com_porcentagem_ou_sublinhado_so_repete_a_igual(): void
    {
        $t = $this->createTenantWithOwner();
        $t['client']->post('/stakeholder-roles', ['name' => 'Sócio 50% da empresa'])->assertCreated();
        $t['client']->post('/stakeholder-roles', ['name' => 'Sócio A1'])->assertCreated();
        $t['client']->post('/stakeholder-roles', ['name' => 'Sócio 50%'])->assertCreated();
        $t['client']->post('/stakeholder-roles', ['name' => 'sócio 50%'])->assertStatus(422);
        // Digitada na parte do processo, a qualificação também só reaproveita a de mesmo nome.
        $matter = $this->matter($t);
        $role = $t['client']->post("/matters/{$matter->id}/parties", ['contactName' => 'Ana', 'roleName' => 'Sócio A_', 'isClient' => true, 'isMainClient' => true])
            ->assertSuccessful()->json('0.roleId');
        $this->assertSame('Sócio A_', StakeholderRole::admin()->findOrFail($role)->name);
    }

    public function test_termo_com_curingas_e_escapado(): void
    {
        $t = $this->createTenantWithOwner();
        $this->matter($t, ['title' => 'Cem por cento 100% garantido']);
        $this->matter($t, ['title' => 'Sem porcentagem']);
        $hits = $t['client']->get('/search?q='.urlencode('100%').'&type=lawsuit')->json();
        $this->assertCount(1, $hits);
        $this->assertStringContainsString('100%', $hits[0]['title']);
        $this->assertSame([], $t['client']->get('/search?q='.urlencode('%%').'&type=lawsuit')->json());
        $this->assertSame([], $t['client']->get('/suggest?type=matter&q='.urlencode('_em p'))->json());
        // Contato: documento por dígitos.
        $t['client']->post('/contacts', ['kind' => 'PERSON', 'name' => 'Documentado', 'documents' => ['cpf' => '529.982.247-25']])->assertStatus(201);
        $found = $t['client']->get('/search?q=52998&type=contact')->json();
        $this->assertSame('Documentado', $found[0]['title']);
        $this->assertSame([], Contact::admin()->where('tenantId', $t['tenant']->id)->where('name', 'Inexistente')->get()->all());
    }

    public function test_equipe_responsavel_acha_o_processo_e_o_corte_vem_depois_do_filtro(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $lawyer = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe da busca']);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $lawyer['user']->id]);
        $word = 'busca'.self::uid();
        $hidden = $visible = [];
        for ($i = 1; $i <= 330; $i++) {
            $hidden[] = ['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => "Oculto $word $i", 'recordNumber' => $i, 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PRIVATE'];
        }
        for ($i = 331; $i <= 460; $i++) {
            $visible[] = ['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => "Da equipe $word $i", 'recordNumber' => $i, 'responsibleId' => null, 'responsibleTeamId' => $team->id, 'createdById' => $u, 'visibility' => 'PRIVATE', 'updatedAt' => Carbon::now()->subDays(2)->format('Y-m-d H:i:s.v')];
        }
        Matter::insertRows($hidden, 'admin');
        Matter::insertRows($visible, 'admin');

        // Os 330 mais recentes são de outra pessoa: o corte antes do filtro escondia tudo.
        $this->assertCount(100, $lawyer['client']->get("/search?q=$word&type=lawsuit")->assertOk()->json());
        $page = $lawyer['client']->get("/search?q=$word&type=lawsuit&totals=1&limit=100")->assertOk()->json();
        $this->assertSame([130, ['lawsuit' => 130], 100], [$page['total'], $page['totals'], count($page['items'])]);
        $next = $lawyer['client']->get("/search?q=$word&type=lawsuit&totals=1&limit=100&cursor=".$page['nextCursor'])->assertOk()->json();
        $this->assertSame([30, null], [count($next['items']), $next['nextCursor']]);
        $this->assertCount(130, array_unique(array_column([...$page['items'], ...$next['items']], 'id')));
    }

    public function test_aba_todos_informa_o_total_de_cada_tipo(): void
    {
        $t = $this->createTenantWithOwner();
        $u = $t['user']->id;
        $word = 'total'.self::uid();
        $rows = array_map(static fn ($i) => ['tenantId' => $t['tenant']->id, 'type' => 'TASK', 'title' => "Tarefa $word $i", 'responsibleId' => $u, 'createdById' => $u], range(1, 25));
        Activity::insertRows($rows, 'admin');
        Consultation::admin()->create(['tenantId' => $t['tenant']->id, 'subject' => "Atendimento $word", 'responsibleId' => $u, 'createdById' => $u, 'createdAt' => Carbon::parse('2026-12-11T01:30:00Z')]);
        $page = $t['client']->get("/search?q=$word&totals=1")->assertOk()->json();
        $this->assertSame([21, 26, null], [count($page['items']), $page['total'], $page['nextCursor']]);
        $this->assertEquals(['task' => 25, 'consultation' => 1], $page['totals']);
        // O dia do atendimento é o de Brasília, não o de UTC.
        $this->assertSame('10/12/2026', collect($page['items'])->firstWhere('type', 'consultation')['subtitle']);
        $this->assertSame('{"items":[],"nextCursor":null,"total":0,"totals":{}}', $t['client']->get('/search?q=nada'.self::uid().'&totals=1')->getContent());
    }

    public function test_sugestoes_acham_com_ou_sem_acento(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'João Conceição', 'nickname' => 'Açaí', 'isClient' => true, 'createdById' => $u]);
        $this->matter($t, ['title' => 'Execução fiscal', 'actionType' => 'Execução']);
        Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Pensão alimentícia', 'responsibleId' => $u, 'createdById' => $u]);
        Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Família']);
        Folder::admin()->create(['tenantId' => $tenantId, 'name' => 'Sucessões', 'number' => '10']);
        StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Curador à lide']);
        foreach (['contact' => 'conceicao', 'client' => 'acai', 'matter' => 'EXECUCAO', 'lawsuit' => 'execução', 'consultation' => 'pensao', 'team' => 'familia', 'folder' => 'sucessoes', 'stakeholder-role' => 'curador a', 'action-type' => 'execucao', 'court' => 'justica'] as $type => $term) {
            $this->assertNotSame([], $t['client']->get("/suggest?type=$type&q=".urlencode($term))->assertOk()->json(), "$type: $term");
        }
        // Pessoa: só quem tem o nome, com ou sem acento.
        $member = $this->addMember($tenantId, 'COLLABORATOR')['user'];
        User::admin()->where('id', $member->id)->update(['name' => 'Áurea Muniz']);
        $this->assertSame([$member->id], array_column($t['client']->get('/suggest?type=user&q=aurea')->json(), 'id'));
    }
}
