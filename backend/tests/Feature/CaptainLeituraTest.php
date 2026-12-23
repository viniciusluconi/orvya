<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\ConsultationNote;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeChat;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use Illuminate\Support\Carbon;
use Tests\ApiClient;
use Tests\TestCase;

/** O que as consultas do Assistente devolvem ao modelo: o marco do prazo de cada publicação e o total de cada lista. */
class CaptainLeituraTest extends TestCase
{
    private FakeOfficeLlm $llm;

    protected function setUp(): void
    {
        parent::setUp();
        $this->llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $this->llm);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        parent::tearDown();
    }

    /**
     * @param  list<array{0: string, 1: array<string, mixed>}>  $tools
     * @return list<mixed>
     */
    private function ask(ApiClient $client, array $tools): array
    {
        $from = count($this->llm->toolResults);
        $this->llm->script = [['tools' => $tools, 'text' => 'ok']];
        $client->post('/captain/copilot', ['message' => 'Consulte'])->assertOk();

        return array_column(array_slice($this->llm->toolResults, $from), 'result');
    }

    /** @param array<string, mixed> $t @param array<string, mixed> $data */
    private static function matter(array $t, string $title, array $data = []): Matter
    {
        return Matter::admin()->create($data + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => $title, 'visibility' => 'PUBLIC', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    /** @param array<string, mixed> $t @param array<string, mixed> $data */
    private static function publication(array $t, Carbon $at, array $data = []): Publication
    {
        return Publication::admin()->create($data + ['tenantId' => $t['tenant']->id, 'source' => 'DJEN', 'publishedAt' => $at, 'content' => 'Intime-se o autor para réplica no prazo de 15 dias.', 'status' => 'RECEIVED']);
    }

    public function test_prazo_da_publicacao_no_chat_e_o_mesmo_do_botao(): void
    {
        $t = $this->createTenantWithOwner();
        $day = Carbon::now('America/Sao_Paulo')->subDays(2)->setTime(12, 0);
        $analysis = ['resumo' => 'Réplica.', 'ato' => 'INTIMACAO', 'atoDescricao' => 'Réplica', 'providencia' => 'Apresentar réplica.', 'prazo' => ['existe' => true, 'dias' => 15, 'contagem' => 'UTEIS', 'finalidade' => 'Réplica', 'fundamento' => '15 dias'],
            'audiencia' => ['existe' => false], 'tarefa' => ['existe' => false], 'pontosDeAtencao' => []];
        foreach (['DJEN' => 'disponibilizacao', 'IMPORT' => 'publicacao'] as $source => $mark) {
            $p = self::publication($t, $day->copy()->utc(), ['source' => $source]);
            $this->llm->script = [['text' => json_encode($analysis)]];
            $button = $t['client']->post("/captain/tasks/publications/{$p->id}", [])->assertOk()->json('result.suggestions.0.dueDate');

            [$list, $one] = $this->ask($t['client'], [['listar_publicacoes', []], ['ver_publicacao', ['id' => $p->id]]]);
            $this->assertSame($mark, $one['marco'] ?? null, "ver_publicacao, $source");
            $this->assertSame($mark, collect($list['itens'] ?? $list)->firstWhere('id', $p->id)['marco'] ?? null, "listar_publicacoes, $source");
            [$calc] = $this->ask($t['client'], [['calcular_prazo', ['data' => $day->format('Y-m-d'), 'dias' => 15, 'marco' => $one['marco']]]]);
            $this->assertSame($button, $calc['vencimento'], $source);
        }

        // A triagem não manda mais tratar toda data como a da publicação.
        $this->assertStringNotContainsString('marco "publicacao"', OfficeChat::SKILLS['publicacoes']['prompt']);
        $this->assertStringContainsString('marco', OfficeChat::SKILLS['publicacoes']['prompt']);
        $this->assertStringContainsString('marco que ela traz', end($this->llm->calls)['descriptions']['calcular_prazo']);
    }

    public function test_andamento_que_veio_de_publicacao_do_djen_diz_que_a_data_e_a_da_disponibilizacao(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, 'Ação de cobrança');
        $at = Carbon::now()->subDays(3);
        $make = static function (array $data) use ($t, $m, $at) {
            $p = self::publication($t, $at, $data + ['matterId' => $m->id]);

            return Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'source' => 'PUBLICATION', 'sourceKey' => 'publication:'.$p->id, 'occurredAt' => $at, 'contentHtml' => '<p>'.$p->content.'</p>']);
        };
        $djen = $make(['content' => 'Vista do DJEN.']);
        $imported = $make(['source' => 'IMPORT', 'content' => 'Vista importada.']);
        $manual = Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => $at, 'contentHtml' => '<p>Reunião.</p>']);

        [$found, $matter] = $this->ask($t['client'], [['buscar_andamentos', ['processoId' => $m->id]], ['ver_processo', ['id' => $m->id]]]);

        $items = collect($found['itens'] ?? $found)->keyBy('id');
        $marks = [$items[$djen->id]['marco'] ?? null, $items[$imported->id]['marco'] ?? null, $items[$manual->id]['marco'] ?? null];
        $this->assertSame(['disponibilizacao', 'publicacao', null], $marks);
        $lines = implode("\n", $matter['andamentos']);
        $this->assertStringContainsString('(publicação, data de disponibilização) Vista do DJEN.', $lines);
        $this->assertStringContainsString('(publicação) Vista importada.', $lines);
    }

    public function test_listas_cortadas_trazem_o_total_e_o_aviso(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        $client = Contact::admin()->create(['tenantId' => $tid, 'kind' => 'PERSON', 'name' => 'Cliente Grande', 'isClient' => true, 'createdById' => $u]);
        $role = StakeholderRole::admin()->create(['tenantId' => $tid, 'name' => 'Autor']);
        for ($i = 1; $i <= 17; $i++) {
            $m = self::matter($t, "Execução $i", $i === 17 ? ['cnjNumber' => '10099988820268260001'] : []);
            MatterParty::admin()->create(['tenantId' => $tid, 'matterId' => $m->id, 'contactId' => $client->id, 'roleId' => $role->id, 'isClient' => true]);
            Activity::admin()->create(['tenantId' => $tid, 'type' => 'TASK', 'title' => "Tarefa $i", 'dueDate' => Carbon::now()->addDays($i)->toDateString(), 'matterId' => $m->id, 'responsibleId' => $u, 'createdById' => $u]);
            Document::admin()->create(['tenantId' => $tid, 'kind' => 'LINK', 'description' => "Peça Alfa $i", 'url' => 'https://example.com', 'responsibleId' => $u, 'createdById' => $u]);
            Contact::admin()->create(['tenantId' => $tid, 'kind' => 'PERSON', 'name' => "Beltrano $i", 'createdById' => $u]);
        }
        for ($i = 1; $i <= 33; $i++) {
            Movement::admin()->create(['tenantId' => $tid, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now()->subMinutes($i), 'contentHtml' => "<p>Andamento $i</p>"]);
        }

        [$matters, $contacts, $documents, $movements, $contact, $few] = $this->ask($t['client'], [
            ['buscar_processos', ['termo' => 'Grande']], ['buscar_contatos', ['termo' => 'Beltrano']], ['buscar_documentos', ['termo' => 'Alfa']], ['buscar_andamentos', ['processoId' => $m->id]], ['ver_contato', ['id' => $client->id]], ['buscar_processos', ['termo' => '10099988820268260001']],
        ]);

        foreach (['processos' => [$matters, 17, 10], 'contatos' => [$contacts, 17, 10], 'documentos' => [$documents, 17, 15], 'andamentos' => [$movements, 33, 30], 'processos do contato' => [$contact['processos'], 17, 15], 'atividades do contato' => [$contact['proximasAtividades'], 17, 10]] as $what => [$list, $total, $shown]) {
            $this->assertSame([$total, $shown], [$list['total'] ?? null, count($list['itens'] ?? [])], $what);
            $this->assertStringStartsWith("Mostrando $shown de $total", $list['observacao'] ?? '', $what);
        }
        // As próximas atividades são de todos os processos do contato, e não só dos que couberam na lista.
        $this->assertSame('Tarefa 1', $contact['proximasAtividades']['itens'][0]['titulo']);
        // Sem corte, só o total.
        $this->assertSame(1, $few['total']);
        $this->assertArrayNotHasKey('observacao', $few);
    }

    public function test_calculos_atrasados_e_modelos_tambem_trazem_o_total(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        $this->setPlanFunctions($tid, []);
        for ($i = 1; $i <= 16; $i++) {
            DebtCalculation::admin()->create(['tenantId' => $tid, 'description' => "Dívida $i", 'createdById' => $u, 'updateDate' => '2026-11-01', 'indexCode' => 'NONE', 'interestRule' => ['kind' => 'NONE'], 'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE']]);
            Activity::admin()->create(['tenantId' => $tid, 'type' => 'DEADLINE', 'title' => "Prazo $i", 'dueDate' => Carbon::now()->subDays($i + 1)->toDateString(), 'responsibleId' => $u, 'createdById' => $u]);
        }
        for ($i = 1; $i <= 81; $i++) {
            DocumentTemplate::admin()->create(['tenantId' => $tid, 'title' => "Modelo $i", 'position' => $i]);
        }

        [$calculations, $deadlines, $templates] = $this->ask($t['client'], [['listar_calculos', []], ['listar_prazos', []], ['listar_modelos', []]]);

        $this->assertSame([16, 15], [$calculations['total'], count($calculations['itens'])]);
        $this->assertStringStartsWith('Mostrando 15 de 16', $calculations['observacao']);
        $this->assertSame([16, 10], [$deadlines['atrasados']['total'], count($deadlines['atrasados']['itens'])]);
        $this->assertStringStartsWith('Mostrando 10 de 16', $deadlines['atrasados']['observacao']);
        $this->assertSame([81, 80], [$templates['total'], count($templates['modelos'])]);
        $this->assertStringStartsWith('Mostrando 80 de 81', $templates['observacao']);
    }

    public function test_publicacoes_do_dia_passam_da_primeira_pagina(): void
    {
        $t = $this->createTenantWithOwner();
        for ($i = 1; $i <= 23; $i++) {
            self::publication($t, Carbon::now()->subHours(2), ['content' => "Intimação $i."]);
        }

        [$first, $second, $beyond] = $this->ask($t['client'], [['listar_publicacoes', ['dias' => 3]], ['listar_publicacoes', ['dias' => 3, 'pagina' => 2]], ['listar_publicacoes', ['dias' => 3, 'pagina' => 3]]]);

        $this->assertSame([23, 20], [$first['total'] ?? null, count($first['itens'] ?? [])]);
        $this->assertStringContainsString('pagina=2', $first['observacao']);
        $this->assertSame([23, 3], [$second['total'], count($second['itens'])]);
        $this->assertArrayNotHasKey('observacao', $second);
        $this->assertCount(23, array_unique([...array_column($first['itens'], 'id'), ...array_column($second['itens'], 'id')]));
        $this->assertSame([23, []], [$beyond['total'], $beyond['itens']]);
    }

    public function test_texto_e_lista_cortados_dizem_que_foram_cortados(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $long = str_repeat('palavra ', 900);
        $m = self::matter($t, 'Ação longa', ['notes' => $long]);
        $c = Contact::admin()->create(['tenantId' => $tid, 'kind' => 'PERSON', 'name' => 'Ana', 'comments' => $long, 'createdById' => $t['user']->id]);
        $a = Activity::admin()->create(['tenantId' => $tid, 'type' => 'TASK', 'title' => 'Tarefa', 'description' => $long, 'matterId' => $m->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        for ($i = 1; $i <= 11; $i++) {
            Activity::admin()->create(['tenantId' => $tid, 'type' => 'TASK', 'title' => "Tarefa $i", 'matterId' => $m->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        }
        $template = DocumentTemplate::admin()->create(['tenantId' => $tid, 'title' => 'Modelo longo', 'contentHtml' => '<p>'.str_repeat('palavra ', 4000).'</p>']);

        [$matter, $contact, $activity, $model] = $this->ask($t['client'], [['ver_processo', ['id' => $m->id]], ['ver_contato', ['id' => $c->id]], ['ver_atividade', ['id' => $a->id]], ['ver_modelo', ['id' => $template->id]]]);

        foreach (['observacoes do processo' => $matter['observacoes'], 'observacoes do contato' => $contact['observacoes'], 'descricao da atividade' => $activity['descricao']] as $what => $text) {
            $this->assertStringEndsWith(' [cortado]', $text, $what);
        }
        $this->assertTrue($model['cortado'] ?? null);
        $this->assertSame([12, 10], [$matter['proximasAtividades']['total'] ?? null, count($matter['proximasAtividades']['itens'] ?? [])]);
    }

    public function test_documentos_dos_andamentos_avisam_que_so_os_mais_recentes_foram_consultados(): void
    {
        $t = $this->createTenantWithOwner();
        // Sem número CNJ: nenhuma consulta sai para o tribunal, e todos ficam sem resposta.
        $m = self::matter($t, 'Ação no tribunal');
        for ($i = 1; $i <= 21; $i++) {
            $last = Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'source' => 'AUTOMATIC', 'sourceKey' => "TJPR:PROJUDI:$i", 'occurredAt' => Carbon::now()->subDays(30 - $i), 'contentHtml' => "<p>Ato $i</p>"]);
        }

        [$all, $one] = $this->ask($t['client'], [['listar_documentos_dos_andamentos', ['processoId' => $m->id]], ['listar_documentos_dos_andamentos', ['processoId' => $m->id, 'andamentoIds' => [$last->id]]]]);

        $this->assertCount(20, $all['semResposta']);
        $this->assertStringContainsString('Só os 20 andamentos mais recentes', $all['observacao']);
        $this->assertStringNotContainsString('Só os 20', $one['observacao']);
    }

    public function test_atendimento_aberto_diz_quantos_registros_tem(): void
    {
        $t = $this->createTenantWithOwner();
        $c = Consultation::admin()->create(['tenantId' => $t['tenant']->id, 'subject' => 'Consulta', 'clientIds' => [], 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        for ($i = 1; $i <= 7; $i++) {
            ConsultationNote::admin()->create(['tenantId' => $t['tenant']->id, 'consultationId' => $c->id, 'authorId' => $t['user']->id, 'occurredAt' => Carbon::now()->subHours($i), 'contentHtml' => "<p>Registro $i</p>"]);
        }
        $this->llm->script = [['text' => 'ok']];
        $t['client']->post('/captain/chat/messages', ['content' => 'Resuma', 'page' => ['path' => "/app/consultations/{$c->id}"]])->assertOk()->streamedContent();

        $this->assertStringContainsString('últimos 5 de 7 registros', (string) json_encode(end($this->llm->calls)['messages'], JSON_UNESCAPED_UNICODE));
    }
}
